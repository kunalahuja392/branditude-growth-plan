-- Restaurant inventory: raw materials with units, min level and shelf life; purchases (with vendor and expiry lots);
-- recipes (BOM) that deduct stock automatically when a KOT is sent (and add it back when an item is cancelled);
-- wastage, physical stock count (variance), and a report with low stock, expiring lots, usage trend and dead stock.
-- Writes go through security-definer functions; members of the business can read.

create table if not exists public.inv_items (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 60),
  unit        text not null default 'kg' check (unit in ('kg','g','l','ml','pcs','pack','dozen','box','bottle','tray')),
  category    text not null default '' check (length(category) <= 40),
  qty         numeric not null default 0,
  min_qty     numeric not null default 0 check (min_qty >= 0),
  cost        numeric not null default 0 check (cost >= 0),          -- per unit, from the latest purchase
  shelf_days  int check (shelf_days is null or shelf_days between 1 and 3650),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists inv_items_name on public.inv_items (business_id, lower(name));

create table if not exists public.inv_vendors (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 80),
  phone       text not null default '',
  gstin       text not null default '',
  created_at  timestamptz not null default now()
);
create unique index if not exists inv_vendors_name on public.inv_vendors (business_id, lower(name));

create table if not exists public.inv_lots (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  item_id     uuid not null references public.inv_items(id) on delete cascade,
  qty_in      numeric not null,
  qty_left    numeric not null,
  cost        numeric not null default 0,
  expires_on  date,
  created_at  timestamptz not null default now()
);
create index if not exists inv_lots_item on public.inv_lots (item_id, expires_on nulls last, created_at) where qty_left > 0;

create table if not exists public.inv_purchases (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  vendor_id   uuid references public.inv_vendors(id) on delete set null,
  vendor_name text not null default '',
  bill_no     text not null default '',
  bill_date   date not null default (now() at time zone 'Asia/Kolkata')::date,
  lines       jsonb not null default '[]',   -- [{item_id, name, qty, unit, unit_cost, amount, expires_on}]
  subtotal    numeric not null default 0,
  gst         numeric not null default 0,
  total       numeric not null default 0,
  paid        boolean not null default false,
  note        text not null default '',
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create index if not exists inv_purchases_biz on public.inv_purchases (business_id, bill_date desc);

create table if not exists public.inv_moves (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  item_id     uuid not null references public.inv_items(id) on delete cascade,
  kind        text not null check (kind in ('purchase','sale','cancel','waste','count','adjust')),
  qty         numeric not null,            -- + in, - out
  cost        numeric not null default 0,  -- per unit at the time
  ref         text not null default '',
  note        text not null default '',
  by_user     uuid,
  at          timestamptz not null default now()
);
create index if not exists inv_moves_item on public.inv_moves (item_id, at desc);
create index if not exists inv_moves_biz on public.inv_moves (business_id, at desc);

create table if not exists public.inv_recipes (
  business_id  uuid not null references public.businesses(id) on delete cascade,
  menu_item_id uuid not null references public.menu_items(id) on delete cascade,
  inv_item_id  uuid not null references public.inv_items(id) on delete cascade,
  qty          numeric not null check (qty > 0),
  primary key (menu_item_id, inv_item_id)
);

-- combos and specials on the menu (used by the AI combos too)
alter table public.menu_items add column if not exists combo jsonb;            -- [{item_id, qty}] for a combo item
alter table public.menu_items add column if not exists compare_price numeric;  -- price before the combo deal (shown struck out)
alter table public.menu_items add column if not exists special_until date;     -- shown as today's special on the QR menu until this date

do $$ declare t text; begin
  foreach t in array array['inv_items','inv_vendors','inv_lots','inv_purchases','inv_moves','inv_recipes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select using (public.is_member(business_id) or public.is_staff())', t || '_read', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- core: move stock (FIFO by expiry for stock going out)
create or replace function public.inv_apply(p_business uuid, p_item uuid, p_delta numeric, p_kind text, p_ref text default '', p_note text default '',
                                            p_cost numeric default null, p_expires date default null) returns void
language plpgsql security definer set search_path = public as $$
declare it public.inv_items; need numeric; l record; take numeric;
begin
  select * into it from public.inv_items where id = p_item and business_id = p_business for update;
  if it.id is null or p_delta = 0 then return; end if;
  update public.inv_items set qty = round(qty + p_delta, 4), updated_at = now(),
         cost = case when p_kind = 'purchase' and p_cost is not null and p_cost > 0 then p_cost else cost end
   where id = p_item;
  insert into public.inv_moves (business_id, item_id, kind, qty, cost, ref, note, by_user)
  values (p_business, p_item, p_kind, round(p_delta, 4), coalesce(p_cost, it.cost), left(coalesce(p_ref, ''), 80), left(coalesce(p_note, ''), 200), auth.uid());
  if p_delta > 0 then
    insert into public.inv_lots (business_id, item_id, qty_in, qty_left, cost, expires_on)
    values (p_business, p_item, p_delta, p_delta, coalesce(p_cost, it.cost),
            coalesce(p_expires, case when p_kind = 'purchase' and it.shelf_days is not null then (now() at time zone 'Asia/Kolkata')::date + it.shelf_days end));
  else
    need := -p_delta;
    for l in select id, qty_left from public.inv_lots where item_id = p_item and qty_left > 0 order by expires_on nulls last, created_at for update loop
      exit when need <= 0;
      take := least(l.qty_left, need);
      update public.inv_lots set qty_left = qty_left - take where id = l.id;
      need := need - take;
    end loop;
  end if;
end $$;
revoke execute on function public.inv_apply(uuid, uuid, numeric, text, text, text, numeric, date) from public, anon, authenticated;

-- recipe lines for one menu item, expanding combos into their parts
create or replace function public.inv_bom(p_menu_item uuid) returns table (inv_item_id uuid, qty numeric)
language sql stable security definer set search_path = public as $$
  select r.inv_item_id, sum(r.qty * x.mult)
    from (select p_menu_item as mid, 1::numeric as mult
          union all
          select (c->>'item_id')::uuid, greatest(1, coalesce((c->>'qty')::numeric, 1))
            from public.menu_items m cross join jsonb_array_elements(coalesce(m.combo, '[]'::jsonb)) c where m.id = p_menu_item) x
    join public.inv_recipes r on r.menu_item_id = x.mid
   group by r.inv_item_id
$$;
revoke execute on function public.inv_bom(uuid) from public, anon, authenticated;

-- KOT sent / item cancelled -> stock follows. Never blocks an order.
create or replace function public.inv_on_order_item() returns trigger
language plpgsql security definer set search_path = public as $$
declare d numeric; mid uuid; biz uuid; r record;
begin
  if tg_op = 'INSERT' then d := new.qty; mid := new.item_id; biz := new.business_id;
  elsif tg_op = 'DELETE' then d := -old.qty; mid := old.item_id; biz := old.business_id;
  else d := new.qty - old.qty; mid := new.item_id; biz := new.business_id; end if;
  if mid is null or d = 0 then return null; end if;
  begin
    for r in select * from public.inv_bom(mid) loop
      perform public.inv_apply(biz, r.inv_item_id, -(r.qty * d), case when d > 0 then 'sale' else 'cancel' end,
                               'order:' || coalesce(new.order_id, old.order_id)::text, '');
    end loop;
  exception when others then
    raise warning 'inventory not updated for %: %', mid, sqlerrm;
  end;
  return null;
end $$;
drop trigger if exists inv_order_items on public.order_items;
create trigger inv_order_items after insert or delete or update of qty on public.order_items
  for each row execute function public.inv_on_order_item();

-- ---------------------------------------------------------------- items, vendors, recipes
create or replace function public.inv_item_save(p_business uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; v_open numeric := coalesce((p->>'opening')::numeric, 0);
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if length(trim(coalesce(p->>'name', ''))) < 1 then raise exception 'Give the item a name'; end if;
  if v_id is null then
    insert into public.inv_items (business_id, name, unit, category, min_qty, cost, shelf_days)
    values (p_business, trim(p->>'name'), coalesce(nullif(p->>'unit', ''), 'kg'), left(trim(coalesce(p->>'category', '')), 40),
            greatest(0, coalesce((p->>'min_qty')::numeric, 0)), greatest(0, coalesce((p->>'cost')::numeric, 0)), nullif(p->>'shelf_days', '')::int)
    returning id into v_id;
    if v_open > 0 then perform public.inv_apply(p_business, v_id, v_open, 'adjust', '', 'Opening stock', nullif((p->>'cost')::numeric, 0)); end if;
  else
    update public.inv_items set name = trim(p->>'name'), unit = coalesce(nullif(p->>'unit', ''), unit), category = left(trim(coalesce(p->>'category', '')), 40),
           min_qty = greatest(0, coalesce((p->>'min_qty')::numeric, 0)), cost = greatest(0, coalesce((p->>'cost')::numeric, cost)),
           shelf_days = nullif(p->>'shelf_days', '')::int, active = coalesce((p->>'active')::boolean, active), updated_at = now()
     where id = v_id and business_id = p_business;
    if not found then raise exception 'Item not found'; end if;
  end if;
  return v_id;
exception when unique_violation then raise exception 'You already have an item called %', trim(p->>'name');
end $$;

create or replace function public.inv_recipe_save(p_business uuid, p_menu_item uuid, p_lines jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if not exists (select 1 from public.menu_items where id = p_menu_item and business_id = p_business) then raise exception 'Menu item not found'; end if;
  delete from public.inv_recipes where menu_item_id = p_menu_item;
  insert into public.inv_recipes (business_id, menu_item_id, inv_item_id, qty)
  select p_business, p_menu_item, (l->>'inv_item_id')::uuid, sum((l->>'qty')::numeric)
    from jsonb_array_elements(coalesce(p_lines, '[]')) l
    join public.inv_items i on i.id = (l->>'inv_item_id')::uuid and i.business_id = p_business
   where (l->>'qty')::numeric > 0
   group by 3;
  get diagnostics n = row_count;
  return n;
end $$;

-- purchase: p = {vendor, vendor_phone, bill_no, bill_date, gst, paid, note, lines:[{item_id | name, unit, qty, unit_cost, expires_on}]}
create or replace function public.inv_purchase(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_vendor uuid; l jsonb; v_item uuid; v_lines jsonb := '[]'; v_sub numeric := 0; v_q numeric; v_c numeric; v_id uuid := gen_random_uuid(); it public.inv_items;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if jsonb_typeof(p->'lines') <> 'array' or jsonb_array_length(p->'lines') = 0 then raise exception 'Add at least one item'; end if;
  if length(trim(coalesce(p->>'vendor', ''))) > 0 then
    insert into public.inv_vendors (business_id, name, phone) values (p_business, trim(p->>'vendor'), left(coalesce(p->>'vendor_phone', ''), 20))
    on conflict (business_id, lower(name)) do update set phone = case when excluded.phone <> '' then excluded.phone else inv_vendors.phone end
    returning id into v_vendor;
  end if;
  for l in select * from jsonb_array_elements(p->'lines') loop
    v_q := coalesce((l->>'qty')::numeric, 0); v_c := greatest(0, coalesce((l->>'unit_cost')::numeric, 0));
    continue when v_q <= 0;
    v_item := nullif(l->>'item_id', '')::uuid;
    if v_item is null then
      select id into v_item from public.inv_items where business_id = p_business and lower(name) = lower(trim(l->>'name'));
      if v_item is null then
        v_item := public.inv_item_save(p_business, jsonb_build_object('name', l->>'name', 'unit', coalesce(nullif(l->>'unit', ''), 'kg'), 'cost', v_c));
      end if;
    end if;
    select * into it from public.inv_items where id = v_item and business_id = p_business;
    if it.id is null then raise exception 'Item not found'; end if;
    perform public.inv_apply(p_business, v_item, v_q, 'purchase', 'purchase:' || v_id, coalesce(p->>'vendor', ''), v_c, nullif(l->>'expires_on', '')::date);
    v_lines := v_lines || jsonb_build_object('item_id', v_item, 'name', it.name, 'qty', v_q, 'unit', it.unit, 'unit_cost', v_c, 'amount', round(v_q * v_c, 2), 'expires_on', nullif(l->>'expires_on', ''));
    v_sub := v_sub + round(v_q * v_c, 2);
  end loop;
  if jsonb_array_length(v_lines) = 0 then raise exception 'Add a quantity for at least one item'; end if;
  insert into public.inv_purchases (id, business_id, vendor_id, vendor_name, bill_no, bill_date, lines, subtotal, gst, total, paid, note, created_by)
  values (v_id, p_business, v_vendor, left(trim(coalesce(p->>'vendor', '')), 80), left(coalesce(p->>'bill_no', ''), 40),
          coalesce(nullif(p->>'bill_date', '')::date, (now() at time zone 'Asia/Kolkata')::date), v_lines, v_sub,
          greatest(0, coalesce((p->>'gst')::numeric, 0)), v_sub + greatest(0, coalesce((p->>'gst')::numeric, 0)), coalesce((p->>'paid')::boolean, false),
          left(coalesce(p->>'note', ''), 200), auth.uid());
  return jsonb_build_object('id', v_id, 'subtotal', v_sub, 'lines', jsonb_array_length(v_lines));
end $$;

create or replace function public.inv_waste(p_business uuid, p_item uuid, p_qty numeric, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Enter the quantity wasted'; end if;
  if length(trim(coalesce(p_reason, ''))) < 2 then raise exception 'Say why it was wasted'; end if;
  perform public.inv_apply(p_business, p_item, -p_qty, 'waste', '', trim(p_reason));
end $$;

-- physical count: p_counts = [{item_id, qty}] -> the difference is booked as 'count' (variance)
create or replace function public.inv_count(p_business uuid, p_counts jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c jsonb; it public.inv_items; d numeric; n int := 0; v numeric := 0;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  for c in select * from jsonb_array_elements(coalesce(p_counts, '[]')) loop
    continue when c->>'qty' is null or c->>'qty' = '';
    select * into it from public.inv_items where id = (c->>'item_id')::uuid and business_id = p_business;
    continue when it.id is null;
    d := round(greatest(0, (c->>'qty')::numeric) - it.qty, 4);
    if d <> 0 then
      perform public.inv_apply(p_business, it.id, d, 'count', 'count', 'Stock count');
      n := n + 1; v := v + d * it.cost;
    end if;
  end loop;
  return jsonb_build_object('changed', n, 'value', round(v, 2));
end $$;

-- ---------------------------------------------------------------- report
create or replace function public.inv_report(p_business uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer stable set search_path = public as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not (public.is_member(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(x order by x->>'name') from (
       select jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'category', i.category, 'qty', i.qty, 'min_qty', i.min_qty, 'cost', i.cost,
              'value', round(greatest(i.qty, 0) * i.cost, 2), 'shelf_days', i.shelf_days, 'active', i.active,
              'low', i.min_qty > 0 and i.qty <= i.min_qty,
              'used7', coalesce(u.u7, 0), 'used_prev7', coalesce(u.p7, 0),
              'trend', case when coalesce(u.p7, 0) > 0 then round((coalesce(u.u7, 0) - u.p7) / u.p7 * 100) end,
              'days_left', case when coalesce(u.u7, 0) > 0 then round(i.qty / (u.u7 / 7.0), 1) end,
              'expiring', coalesce(e.qty, 0), 'expiring_on', e.first_day,
              'recipes', (select count(*) from public.inv_recipes r where r.inv_item_id = i.id)) x
         from public.inv_items i
         left join lateral (select -sum(qty) filter (where at >= now() - interval '7 days') u7,
                                   -sum(qty) filter (where at < now() - interval '7 days') p7
                              from public.inv_moves m where m.item_id = i.id and m.kind in ('sale','cancel') and m.at >= now() - interval '14 days') u on true
         left join lateral (select sum(qty_left) qty, min(expires_on) first_day from public.inv_lots l
                             where l.item_id = i.id and l.qty_left > 0 and l.expires_on is not null and l.expires_on <= v_today + 2) e on true
        where i.business_id = p_business) z(x)), '[]'),
    'value', coalesce((select round(sum(greatest(qty, 0) * cost), 2) from public.inv_items where business_id = p_business and active), 0),
    'purchases', coalesce((select jsonb_build_object('count', count(*), 'total', sum(total), 'unpaid', sum(total) filter (where not paid))
                             from public.inv_purchases where business_id = p_business and bill_date between p_from and p_to), '{}'),
    'waste', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'qty', -m.qty, 'value', round(-m.qty * m.cost, 2), 'reason', m.note, 'at', m.at) order by m.at desc)
                         from public.inv_moves m join public.inv_items i on i.id = m.item_id
                        where m.business_id = p_business and m.kind = 'waste' and (m.at at time zone 'Asia/Kolkata')::date between p_from and p_to), '[]'),
    'variance', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'qty', m.qty, 'value', round(m.qty * m.cost, 2), 'at', m.at) order by m.at desc)
                            from public.inv_moves m join public.inv_items i on i.id = m.item_id
                           where m.business_id = p_business and m.kind = 'count' and (m.at at time zone 'Asia/Kolkata')::date between p_from and p_to), '[]'),
    'used', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'qty', z.q, 'value', z.v) order by z.v desc)
                        from (select item_id, -sum(qty) q, round(-sum(qty * cost), 2) v from public.inv_moves
                               where business_id = p_business and kind in ('sale','cancel') and (at at time zone 'Asia/Kolkata')::date between p_from and p_to group by item_id) z
                        join public.inv_items i on i.id = z.item_id), '[]'));
end $$;

revoke execute on function public.inv_item_save(uuid, jsonb), public.inv_recipe_save(uuid, uuid, jsonb), public.inv_purchase(uuid, jsonb),
  public.inv_waste(uuid, uuid, numeric, text), public.inv_count(uuid, jsonb), public.inv_report(uuid, date, date) from public, anon;
grant execute on function public.inv_item_save(uuid, jsonb), public.inv_recipe_save(uuid, uuid, jsonb), public.inv_purchase(uuid, jsonb),
  public.inv_waste(uuid, uuid, numeric, text), public.inv_count(uuid, jsonb), public.inv_report(uuid, date, date) to authenticated;
