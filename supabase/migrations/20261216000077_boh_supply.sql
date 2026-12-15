-- Back of House Co: Branditude's own supply business. Restaurants order raw materials from it inside the portal
-- (Inventory → Order supplies). Branditude staff manage the catalogue and the orders in the admin portal.
--   * sup_products: catalogue (pack of N units, price per pack before GST, GST %, min packs, in stock)
--   * settings key 'boh_supply' (public): {active, name, phone, min_order, delivery_fee, free_above, note}
--   * sup_orders: placed → confirmed → dispatched → delivered (or cancelled). Prices are worked out here, never trusted from the app.
--   * "Received" turns a delivered/dispatched order into an Inventory purchase (vendor Back of House Co): stock goes up
--     at the right cost per unit. Each product can be linked to one of the restaurant's stock items (sup_links).

create table if not exists public.sup_products (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 80),
  category    text not null default '' check (length(category) <= 40),
  description text not null default '' check (length(description) <= 300),
  unit        text not null default 'kg' check (unit in ('kg','g','l','ml','pcs','pack','dozen','box','bottle','tray')),
  pack_size   numeric not null default 1 check (pack_size > 0),
  price       numeric not null check (price >= 0),          -- per pack, before GST
  gst_rate    numeric not null default 0 check (gst_rate in (0, 5, 12, 18, 28)),
  min_qty     int not null default 1 check (min_qty >= 1),   -- packs
  image_url   text not null default '',
  in_stock    boolean not null default true,
  active      boolean not null default true,
  sort        int not null default 100,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.sup_products enable row level security;
drop policy if exists sup_products_read on public.sup_products;
drop policy if exists sup_products_write on public.sup_products;
create policy sup_products_read on public.sup_products for select using ((active and auth.uid() is not null) or public.is_staff());
create policy sup_products_write on public.sup_products for all using (public.is_staff()) with check (public.is_staff());
grant select, insert, update, delete on public.sup_products to authenticated;

insert into public.settings (key, value, public) values
  ('boh_supply', '{"active": true, "name": "Back of House Co", "phone": "", "min_order": 0, "delivery_fee": 0, "free_above": 0, "note": "Order by 9 pm for next-day delivery."}', true)
on conflict (key) do nothing;

create sequence if not exists public.sup_order_no;
create table if not exists public.sup_orders (
  id            uuid primary key default gen_random_uuid(),
  order_no      bigint not null default nextval('public.sup_order_no'),
  business_id   uuid not null references public.businesses(id) on delete cascade,
  status        text not null default 'placed' check (status in ('placed','confirmed','dispatched','delivered','cancelled')),
  lines         jsonb not null default '[]',   -- [{product_id, name, unit, pack_size, qty, price, gst_rate, amount, gst}]
  subtotal      numeric not null default 0,
  gst           numeric not null default 0,
  delivery_fee  numeric not null default 0,
  total         numeric not null default 0,
  deliver_on    date,
  address       text not null default '',
  contact       text not null default '',
  phone         text not null default '',
  note          text not null default '',
  pay_mode      text not null default 'cod' check (pay_mode in ('cod','upi','credit')),
  paid          boolean not null default false,
  cancel_reason text not null default '',
  purchase_id   uuid references public.inv_purchases(id) on delete set null,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  status_at     jsonb not null default '{}'
);
create index if not exists sup_orders_biz on public.sup_orders (business_id, created_at desc);
create index if not exists sup_orders_status on public.sup_orders (status, created_at desc);
alter table public.sup_orders enable row level security;
drop policy if exists sup_orders_read on public.sup_orders;
create policy sup_orders_read on public.sup_orders for select using (public.is_member(business_id) or public.is_staff());
grant select on public.sup_orders to authenticated;

create table if not exists public.sup_links (
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id  uuid not null references public.sup_products(id) on delete cascade,
  inv_item_id uuid not null references public.inv_items(id) on delete cascade,
  primary key (business_id, product_id)
);
alter table public.sup_links enable row level security;
drop policy if exists sup_links_read on public.sup_links;
create policy sup_links_read on public.sup_links for select using (public.is_member(business_id) or public.is_staff());
grant select on public.sup_links to authenticated;

-- ---------------------------------------------------------------- restaurant side
-- p = {lines:[{product_id, qty}], deliver_on, note, pay_mode, address?, contact?, phone?}
create or replace function public.sup_place_order(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cfg jsonb := coalesce((select value from public.settings where key = 'boh_supply'), '{}'); l jsonb; pr public.sup_products; v_q int;
        v_lines jsonb := '[]'; v_sub numeric := 0; v_gst numeric := 0; v_fee numeric; v_amt numeric; o public.sup_orders; b public.businesses;
        v_day date := coalesce(nullif(p->>'deliver_on', '')::date, (now() at time zone 'Asia/Kolkata')::date + 1);
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if not coalesce((cfg->>'active')::boolean, true) then raise exception '% is not taking orders right now', coalesce(cfg->>'name', 'Back of House Co'); end if;
  if jsonb_typeof(p->'lines') <> 'array' or jsonb_array_length(p->'lines') = 0 then raise exception 'Add at least one product'; end if;
  if jsonb_array_length(p->'lines') > 80 then raise exception 'Too many lines in one order'; end if;
  if v_day < (now() at time zone 'Asia/Kolkata')::date or v_day > (now() at time zone 'Asia/Kolkata')::date + 30 then raise exception 'Pick a delivery date in the next 30 days'; end if;
  for l in select * from jsonb_array_elements(p->'lines') loop
    v_q := coalesce((l->>'qty')::int, 0);
    continue when v_q <= 0;
    select * into pr from public.sup_products where id = (l->>'product_id')::uuid and active;
    if pr.id is null then raise exception 'A product is no longer available. Refresh and try again.'; end if;
    if not pr.in_stock then raise exception '% is out of stock', pr.name; end if;
    if v_q < pr.min_qty then raise exception 'Minimum % packs of %', pr.min_qty, pr.name; end if;
    if v_q > 999 then raise exception 'Too many packs of %', pr.name; end if;
    v_amt := round(pr.price * v_q, 2);
    v_lines := v_lines || jsonb_build_object('product_id', pr.id, 'name', pr.name, 'unit', pr.unit, 'pack_size', pr.pack_size, 'qty', v_q, 'price', pr.price,
                                             'gst_rate', pr.gst_rate, 'amount', v_amt, 'gst', round(v_amt * pr.gst_rate / 100, 2));
    v_sub := v_sub + v_amt; v_gst := v_gst + round(v_amt * pr.gst_rate / 100, 2);
  end loop;
  if jsonb_array_length(v_lines) = 0 then raise exception 'Add at least one product'; end if;
  if coalesce((cfg->>'min_order')::numeric, 0) > 0 and v_sub < (cfg->>'min_order')::numeric then
    raise exception 'Minimum order is Rs %', (cfg->>'min_order')::numeric; end if;
  v_fee := case when coalesce((cfg->>'free_above')::numeric, 0) > 0 and v_sub >= (cfg->>'free_above')::numeric then 0 else coalesce((cfg->>'delivery_fee')::numeric, 0) end;
  select * into b from public.businesses where id = p_business;
  insert into public.sup_orders (business_id, lines, subtotal, gst, delivery_fee, total, deliver_on, address, contact, phone, note, pay_mode, created_by, status_at)
  values (p_business, v_lines, v_sub, v_gst, v_fee, round(v_sub + v_gst + v_fee), v_day,
          left(coalesce(nullif(trim(p->>'address'), ''), concat_ws(', ', nullif(b.address, ''), nullif(b.city, ''))), 300),
          left(coalesce(nullif(trim(p->>'contact'), ''), ''), 80), left(coalesce(nullif(trim(p->>'phone'), ''), b.phone, ''), 20),
          left(coalesce(p->>'note', ''), 300), case when p->>'pay_mode' in ('cod','upi','credit') then p->>'pay_mode' else 'cod' end, auth.uid(),
          jsonb_build_object('placed', now()))
  returning * into o;
  return to_jsonb(o);
end $$;

create or replace function public.sup_cancel_order(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.sup_orders;
begin
  select * into o from public.sup_orders where id = p_id for update;
  if o.id is null then raise exception 'Order not found'; end if;
  if public.is_staff() then null;
  elsif not public.can_use(o.business_id, 'menu') then raise exception 'Not allowed';
  elsif o.status <> 'placed' then raise exception 'This order is already %. Call Back of House Co to change it.', o.status; end if;
  if o.status in ('delivered','cancelled') then raise exception 'This order is already %', o.status; end if;
  update public.sup_orders set status = 'cancelled', cancel_reason = left(coalesce(p_reason, ''), 200), updated_at = now(),
         status_at = status_at || jsonb_build_object('cancelled', now()) where id = p_id;
end $$;

-- received: p_lines = [{i (line index), qty (packs received), inv_item_id (optional: link to an existing stock item)}]
-- adds stock as an Inventory purchase from Back of House Co, at price per unit = pack price / pack size
create or replace function public.sup_receive(p_id uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.sup_orders; l jsonb; r jsonb; v_i int; v_q numeric; v_item uuid; it public.inv_items; v_units numeric; v_unit text; v_mult numeric;
        v_plines jsonb := '[]'; v_pur jsonb; cfg jsonb := coalesce((select value from public.settings where key = 'boh_supply'), '{}');
begin
  select * into o from public.sup_orders where id = p_id for update;
  if o.id is null or not public.can_use(o.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if o.purchase_id is not null then raise exception 'Already received into stock'; end if;
  if o.status not in ('confirmed','dispatched','delivered') then raise exception 'You can mark it received once it is on its way'; end if;
  for v_i in 0 .. jsonb_array_length(o.lines) - 1 loop
    l := o.lines -> v_i;
    select x into r from jsonb_array_elements(coalesce(p_lines, '[]')) x where (x->>'i')::int = v_i;
    v_q := greatest(0, coalesce((r->>'qty')::numeric, (l->>'qty')::numeric));
    continue when v_q = 0;
    v_item := coalesce(nullif(r->>'inv_item_id', '')::uuid, (select inv_item_id from public.sup_links where business_id = o.business_id and product_id = (l->>'product_id')::uuid));
    v_units := v_q * (l->>'pack_size')::numeric; v_unit := l->>'unit'; v_mult := 1;
    if v_item is not null then
      select * into it from public.inv_items where id = v_item and business_id = o.business_id;
      if it.id is null then v_item := null;
      else  -- convert between kg/g and l/ml when the stock item uses the other one
        v_mult := case when v_unit = it.unit then 1 when v_unit = 'kg' and it.unit = 'g' then 1000 when v_unit = 'g' and it.unit = 'kg' then 0.001
                       when v_unit = 'l' and it.unit = 'ml' then 1000 when v_unit = 'ml' and it.unit = 'l' then 0.001 else null end;
        if v_mult is null then raise exception '% comes in %, but your stock item % is counted in %. Pick another stock item or none.', l->>'name', v_unit, it.name, it.unit; end if;
      end if;
    end if;
    if v_item is null then
      select id into v_item from public.inv_items where business_id = o.business_id and lower(name) = lower(l->>'name') and unit = v_unit;
      if v_item is null then
        v_item := public.inv_item_save(o.business_id, jsonb_build_object('name', l->>'name', 'unit', v_unit, 'category', 'Back of House Co'));
      end if;
      v_mult := 1;
    end if;
    insert into public.sup_links (business_id, product_id, inv_item_id) values (o.business_id, (l->>'product_id')::uuid, v_item)
    on conflict (business_id, product_id) do update set inv_item_id = excluded.inv_item_id;
    v_plines := v_plines || jsonb_build_object('item_id', v_item, 'qty', round(v_units * v_mult, 4),
                                               'unit_cost', round((l->>'price')::numeric / ((l->>'pack_size')::numeric * v_mult), 4));
  end loop;
  if jsonb_array_length(v_plines) = 0 then raise exception 'Nothing received'; end if;
  v_pur := public.inv_purchase(o.business_id, jsonb_build_object('vendor', coalesce(cfg->>'name', 'Back of House Co'), 'vendor_phone', coalesce(cfg->>'phone', ''),
             'bill_no', 'BOH-' || o.order_no, 'bill_date', (now() at time zone 'Asia/Kolkata')::date, 'gst', o.gst, 'paid', o.paid, 'lines', v_plines));
  update public.sup_orders set purchase_id = (v_pur->>'id')::uuid, status = 'delivered', updated_at = now(),
         status_at = status_at || case when status <> 'delivered' then jsonb_build_object('delivered', now()) else '{}' end where id = p_id;
  return v_pur;
end $$;

-- ---------------------------------------------------------------- Back of House Co (Branditude staff)
create or replace function public.sup_set_status(p_id uuid, p_status text, p_paid boolean default null) returns void
language plpgsql security definer set search_path = public as $$
declare o public.sup_orders;
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  select * into o from public.sup_orders where id = p_id for update;
  if o.id is null then raise exception 'Order not found'; end if;
  if p_status is not null then
    if p_status not in ('confirmed','dispatched','delivered') then raise exception 'Unknown status'; end if;
    if o.status = 'cancelled' then raise exception 'This order was cancelled'; end if;
    update public.sup_orders set status = p_status, updated_at = now(), status_at = status_at || jsonb_build_object(p_status, now()) where id = p_id;
  end if;
  if p_paid is not null then update public.sup_orders set paid = p_paid, updated_at = now() where id = p_id; end if;
end $$;

revoke execute on function public.sup_place_order(uuid, jsonb), public.sup_cancel_order(uuid, text), public.sup_receive(uuid, jsonb), public.sup_set_status(uuid, text, boolean) from public, anon;
grant execute on function public.sup_place_order(uuid, jsonb), public.sup_cancel_order(uuid, text), public.sup_receive(uuid, jsonb), public.sup_set_status(uuid, text, boolean) to authenticated;
