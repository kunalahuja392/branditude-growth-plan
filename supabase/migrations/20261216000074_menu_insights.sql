-- Menu insights and smart combos, plus "Call waiter" from the QR menu.
--   * menu_insights: sales per item (with trend vs the previous period), items ordered together, low sellers and items
--     never ordered, dead stock (ingredients slowing down or expiring, from inventory), and combo suggestions:
--       - lift: a low seller paired with a best seller from another category it is ordered with (or the top seller)
--       - clearance ("Chef's special"): dishes using ingredients at spoilage risk, with a best seller
--       - bundle: two items customers already order together, at a small discount
--   * menu_combo_create: one tap turns a suggestion into a combo item (category "Combos & specials"), shown as
--     today's special with the old price struck out on the QR menu until the date you pick. Stock is deducted from
--     the parts' recipes.
--   * table_calls: guests tap "Call waiter" (waiter, water, bill, cutlery) on the QR menu; the waiter app shows it.

create or replace function public.menu_insights(p_business uuid, p_days int default 30) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_days int := least(greatest(coalesce(p_days, 30), 7), 180); v_from timestamptz := now() - make_interval(days => v_days);
        v_prev timestamptz := now() - make_interval(days => v_days * 2); res jsonb; items jsonb; pairs jsonb; dead jsonb; combos jsonb := '[]';
        r record; b record; n int := 0;
begin
  if not (public.is_member(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;

  create temp table if not exists _mi_sales (item_id uuid primary key, qty numeric, revenue numeric, orders int, prev_qty numeric) on commit drop;
  truncate _mi_sales;
  insert into _mi_sales
  select oi.item_id, coalesce(sum(oi.qty) filter (where o.created_at >= v_from), 0), coalesce(sum(oi.qty * oi.price) filter (where o.created_at >= v_from), 0),
         count(distinct o.id) filter (where o.created_at >= v_from), coalesce(sum(oi.qty) filter (where o.created_at < v_from), 0)
    from public.order_items oi join public.orders o on o.id = oi.order_id
   where o.business_id = p_business and o.status <> 'cancelled' and o.created_at >= v_prev and oi.item_id is not null
   group by oi.item_id;

  create temp table if not exists _mi_items (id uuid primary key, name text, price numeric, category_id uuid, cat text, qty numeric, revenue numeric,
                                             orders int, prev_qty numeric, is_combo boolean, age_days int, rnk int) on commit drop;
  truncate _mi_items;
  insert into _mi_items
  select m.id, m.name, m.price, m.category_id, coalesce(c.name, ''), coalesce(s.qty, 0), coalesce(s.revenue, 0), coalesce(s.orders, 0), coalesce(s.prev_qty, 0),
         m.combo is not null, extract(day from now() - m.created_at)::int, 0
    from public.menu_items m left join public.menu_categories c on c.id = m.category_id left join _mi_sales s on s.item_id = m.id
   where m.business_id = p_business and m.available;
  update _mi_items x set rnk = z.r from (select id, rank() over (order by qty desc, revenue desc) r from _mi_items where not is_combo) z where z.id = x.id;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'category', cat, 'qty', qty, 'revenue', revenue, 'orders', orders,
           'prev_qty', prev_qty, 'trend', case when prev_qty > 0 then round((qty - prev_qty) / prev_qty * 100) end, 'combo', is_combo, 'rank', rnk) order by qty desc, revenue desc), '[]')
    into items from _mi_items;

  -- items ordered together (same bill, or same order when not billed yet)
  create temp table if not exists _mi_pairs (a uuid, b uuid, n int) on commit drop;
  truncate _mi_pairs;
  insert into _mi_pairs
  select x.item_id, y.item_id, count(distinct x.basket)
    from (select distinct coalesce(o.bill_id::text, o.id::text) basket, oi.item_id from public.order_items oi join public.orders o on o.id = oi.order_id
           where o.business_id = p_business and o.status <> 'cancelled' and o.created_at >= v_from and oi.item_id is not null) x
    join (select distinct coalesce(o.bill_id::text, o.id::text) basket, oi.item_id from public.order_items oi join public.orders o on o.id = oi.order_id
           where o.business_id = p_business and o.status <> 'cancelled' and o.created_at >= v_from and oi.item_id is not null) y
      on y.basket = x.basket and y.item_id > x.item_id
   group by 1, 2 having count(distinct x.basket) >= 2;
  select coalesce(jsonb_agg(jsonb_build_object('a', ia.name, 'a_id', ia.id, 'b', ib.name, 'b_id', ib.id, 'times', p.n) order by p.n desc), '[]')
    into pairs from (select * from _mi_pairs order by n desc limit 12) p join _mi_items ia on ia.id = p.a join _mi_items ib on ib.id = p.b;

  -- dead stock from inventory: expiring within 2 days, or usage down 30%+ week on week with stock above the minimum
  select coalesce(jsonb_agg(d), '[]') into dead from (
    select jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'qty', i.qty, 'expiring', coalesce(e.q, 0), 'expiring_on', e.d,
             'trend', case when u.p7 > 0 then round((u.u7 - u.p7) / u.p7 * 100) end,
             'dishes', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name)), '[]') from public.inv_recipes rr join public.menu_items m on m.id = rr.menu_item_id
                         where rr.inv_item_id = i.id and m.available and m.combo is null)) d
      from public.inv_items i
      left join lateral (select coalesce(-sum(qty) filter (where at >= now() - interval '7 days'), 0) u7, coalesce(-sum(qty) filter (where at < now() - interval '7 days'), 0) p7
                           from public.inv_moves where item_id = i.id and kind in ('sale','cancel') and at >= now() - interval '14 days') u on true
      left join lateral (select sum(qty_left) q, min(expires_on) d from public.inv_lots where item_id = i.id and qty_left > 0 and expires_on is not null
                          and expires_on <= (now() at time zone 'Asia/Kolkata')::date + 2) e on true
     where i.business_id = p_business and i.active and i.qty > 0
       and (coalesce(e.q, 0) > 0 or (u.p7 > 0 and u.u7 <= u.p7 * 0.7 and i.qty > i.min_qty))
     order by coalesce(e.d, '2999-01-01'), i.name limit 6) z;

  -- combo suggestions
  -- 1. clearance: a dish using a dead-stock ingredient + a best seller from another category
  for r in select (dd->>'name') ing, (dd->'dishes'->0->>'id')::uuid dish, dd->>'expiring_on' exp from jsonb_array_elements(dead) dd
            where jsonb_array_length(dd->'dishes') > 0 loop
    exit when n >= 3;
    select * into b from _mi_items where not is_combo and id <> r.dish and coalesce(category_id::text, '') <> coalesce((select category_id::text from _mi_items where id = r.dish), '-')
     order by rnk limit 1;
    continue when b.id is null;
    combos := combos || jsonb_build_object('type', 'clearance', 'reason', 'Uses ' || r.ing || case when r.exp is not null then ', which expires ' || to_char(r.exp::date, 'DD Mon') else ' before it slows down further' end,
      'items', jsonb_build_array(jsonb_build_object('id', r.dish, 'name', (select name from _mi_items where id = r.dish), 'price', (select price from _mi_items where id = r.dish)),
                                 jsonb_build_object('id', b.id, 'name', b.name, 'price', b.price)));
    n := n + 1;
  end loop;
  -- 2. lift: low sellers (at least a week on the menu) with the best seller they're ordered with, or the top seller from another category
  for r in select * from _mi_items where not is_combo and age_days >= 7 and rnk > greatest(3, (select count(*) from _mi_items where not is_combo) / 2)
            order by qty, revenue limit 4 loop
    select i.* into b from _mi_items i left join _mi_pairs p on (p.a = r.id and p.b = i.id) or (p.b = r.id and p.a = i.id)
     where not i.is_combo and i.id <> r.id and i.rnk <= 5 and coalesce(i.category_id::text, '') <> coalesce(r.category_id::text, '-')
     order by coalesce(p.n, 0) desc, i.rnk limit 1;
    continue when b.id is null;
    combos := combos || jsonb_build_object('type', 'lift', 'reason', r.name || ' sold ' || r.qty::int || ' in ' || v_days || ' days; ' || b.name || ' is a top seller',
      'items', jsonb_build_array(jsonb_build_object('id', r.id, 'name', r.name, 'price', r.price), jsonb_build_object('id', b.id, 'name', b.name, 'price', b.price)));
  end loop;
  -- 3. bundle: pairs already ordered together
  for r in select p.*, ia.name an, ia.price ap, ib.name bn, ib.price bp from _mi_pairs p join _mi_items ia on ia.id = p.a join _mi_items ib on ib.id = p.b
            where not ia.is_combo and not ib.is_combo order by p.n desc limit 3 loop
    combos := combos || jsonb_build_object('type', 'bundle', 'reason', 'Ordered together ' || r.n || ' times in ' || v_days || ' days',
      'items', jsonb_build_array(jsonb_build_object('id', r.a, 'name', r.an, 'price', r.ap), jsonb_build_object('id', r.b, 'name', r.bn, 'price', r.bp)));
  end loop;
  -- suggested price: 15% off for clearance and lift, 10% for bundles, ending in 9
  select coalesce(jsonb_agg(c || jsonb_build_object('compare', s.t, 'price', greatest(9, ceil(s.t * case when c->>'type' = 'bundle' then 0.9 else 0.85 end / 10) * 10 - 1))), '[]')
    into combos from jsonb_array_elements(combos) c cross join lateral (select sum((x->>'price')::numeric) t from jsonb_array_elements(c->'items') x) s;

  res := jsonb_build_object('days', v_days, 'items', items, 'pairs', pairs, 'dead_stock', dead, 'combos', combos,
    'never_ordered', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price, 'category', cat) order by name) from _mi_items where qty = 0 and not is_combo and age_days >= 7), '[]'),
    'totals', (select jsonb_build_object('qty', coalesce(sum(qty), 0), 'revenue', coalesce(sum(revenue), 0), 'items', count(*)) from _mi_items));
  return res;
end $$;

-- p = {name, description, items:[{id, qty}], price, special_days, food_type?}
create or replace function public.menu_combo_create(p_business uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_cat uuid; v_id uuid; v_items jsonb; v_cmp numeric; v_veg boolean; v_days int := least(greatest(coalesce((p->>'special_days')::int, 0), 0), 60);
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if length(trim(coalesce(p->>'name', ''))) < 2 then raise exception 'Give the combo a name'; end if;
  select jsonb_agg(jsonb_build_object('item_id', m.id, 'qty', greatest(1, coalesce((x->>'qty')::int, 1)))), sum(m.price * greatest(1, coalesce((x->>'qty')::int, 1))),
         bool_and(m.food_type = 'veg')
    into v_items, v_cmp, v_veg
    from jsonb_array_elements(coalesce(p->'items', '[]')) x join public.menu_items m on m.id = (x->>'id')::uuid and m.business_id = p_business and m.combo is null;
  if v_items is null or jsonb_array_length(v_items) < 2 then raise exception 'A combo needs at least 2 menu items'; end if;
  if coalesce((p->>'price')::numeric, 0) <= 0 then raise exception 'Set the combo price'; end if;
  select id into v_cat from public.menu_categories where business_id = p_business and lower(name) = 'combos & specials';
  if v_cat is null then
    insert into public.menu_categories (business_id, name, sort) values (p_business, 'Combos & specials', -1) returning id into v_cat;
  end if;
  insert into public.menu_items (business_id, category_id, name, description, price, food_type, available, bestseller, sort, combo, compare_price, special_until)
  values (p_business, v_cat, left(trim(p->>'name'), 80), left(coalesce(p->>'description', ''), 300), (p->>'price')::numeric,
          case when v_veg then 'veg' else 'nonveg' end, true, false, 0, v_items, case when v_cmp > (p->>'price')::numeric then v_cmp end,
          case when v_days > 0 then (now() at time zone 'Asia/Kolkata')::date + v_days - 1 end)
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.menu_insights(uuid, int), public.menu_combo_create(uuid, jsonb) from public, anon;
grant execute on function public.menu_insights(uuid, int), public.menu_combo_create(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------- QR menu: specials + call waiter
create table if not exists public.table_calls (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  table_id    uuid references public.dining_tables(id) on delete set null,
  table_label text not null default '',
  kind        text not null default 'waiter' check (kind in ('waiter','water','bill','cutlery')),
  status      text not null default 'new' check (status in ('new','done')),
  created_at  timestamptz not null default now(),
  done_at     timestamptz,
  done_by     uuid
);
create index if not exists table_calls_open on public.table_calls (business_id, status, created_at desc);
alter table public.table_calls enable row level security;
drop policy if exists table_calls_read on public.table_calls;
create policy table_calls_read on public.table_calls for select using (public.is_member(business_id) or public.is_staff());
grant select on public.table_calls to authenticated;

create or replace function public.call_waiter(p_slug text, p_table uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.businesses; t public.dining_tables;
begin
  select * into b from public.businesses where slug = p_slug;
  if b.id is null or not public.biz_open(b.id) or not public.has_module(b.id, 'menu') then raise exception 'Menu not found'; end if;
  select * into t from public.dining_tables where id = p_table and business_id = b.id and active;
  if t.id is null then raise exception 'Scan the QR on your table to call a waiter'; end if;
  if p_kind not in ('waiter','water','bill','cutlery') then raise exception 'Unknown request'; end if;
  if exists (select 1 from public.table_calls where table_id = t.id and kind = p_kind and status = 'new' and created_at > now() - interval '2 minutes') then
    return jsonb_build_object('ok', true, 'again', true);
  end if;
  if (select count(*) from public.table_calls where table_id = t.id and created_at > now() - interval '10 minutes') >= 8 then raise exception 'Please wait, a waiter is on the way'; end if;
  insert into public.table_calls (business_id, table_id, table_label, kind) values (b.id, t.id, t.label, p_kind);
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.call_waiter(text, uuid, text) to anon, authenticated;

create or replace function public.table_call_done(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c public.table_calls;
begin
  select * into c from public.table_calls where id = p_id;
  if c.id is null or not public.can_use(c.business_id, 'menu') then raise exception 'Not allowed'; end if;
  update public.table_calls set status = 'done', done_at = now(), done_by = auth.uid() where id = p_id and status = 'new';
end $$;
revoke execute on function public.table_call_done(uuid) from public, anon;
grant execute on function public.table_call_done(uuid) to authenticated;

-- public menu: same as before, plus combo parts, the struck-out price and today's specials
create or replace function public.public_menu(p_slug text, p_table uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b public.businesses; ms public.menu_settings; t public.dining_tables; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into b from public.businesses where slug = p_slug;
  if b.id is null or not public.biz_open(b.id) or not public.has_module(b.id, 'menu') then return null; end if;
  select * into ms from public.menu_settings where business_id = b.id;
  if p_table is not null then select * into t from public.dining_tables where id = p_table and business_id = b.id and active; end if;
  return jsonb_build_object(
    'name', b.name, 'city', b.city, 'slug', b.slug, 'country_code', coalesce(nullif(b.country_code,''),'91'),
    'ordering_on', coalesce(ms.ordering_on, true), 'show_prices', coalesce(ms.show_prices, true), 'note', coalesce(ms.note, ''),
    'table', case when t.id is null then null else jsonb_build_object('id', t.id, 'label', t.label) end,
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.sort, c.name)
                            from public.menu_categories c where c.business_id = b.id and c.active), '[]'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'category_id', i.category_id, 'name', i.name, 'description', i.description,
                        'price', case when coalesce(ms.show_prices, true) then i.price else null end, 'food_type', i.food_type, 'image_url', i.image_url,
                        'available', i.available, 'bestseller', i.bestseller,
                        'compare_price', case when coalesce(ms.show_prices, true) then i.compare_price end,
                        'special', i.special_until is not null and i.special_until >= v_today,
                        'parts', case when i.combo is not null then (select jsonb_agg(m.name || case when (x->>'qty')::int > 1 then ' × ' || (x->>'qty') else '' end)
                                   from jsonb_array_elements(i.combo) x join public.menu_items m on m.id = (x->>'item_id')::uuid) end) order by i.sort, i.name)
                       from public.menu_items i left join public.menu_categories c on c.id = i.category_id
                       where i.business_id = b.id and (c.id is null or c.active)
                         and (i.combo is null or i.special_until is null or i.special_until >= v_today)), '[]'));
end $$;
grant execute on function public.public_menu(text, uuid) to anon, authenticated;
