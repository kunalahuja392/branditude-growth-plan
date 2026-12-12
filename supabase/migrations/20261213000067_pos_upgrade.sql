-- POS upgrade (13 Dec 2026), to match what cafes expect from Petpooja:
--   * sizes & add-ons on KOTs (same menu_items.options as online orders, priced here, never trusted from the screen)
--   * item short codes, table sections (AC / Outdoor…), "bill printed, not paid" table state
--   * cancel a sent item with a reason (kept in pos_voids for the day report)
--   * complimentary (NC) bills with a reason
--   * customer on the bill: every bill with a phone becomes a visit (customer list, lapsed regulars, points earned),
--     and loyalty points can pay part of the bill
--   * split one table's bill, day-end report (item-, category-, payment-, hour-wise, cancellations)

-- ---------------------------------------------------------------- schema
alter table public.dining_tables add column if not exists section text not null default '';
alter table public.menu_items add column if not exists short_code text not null default '';
create index if not exists menu_items_code on public.menu_items (business_id, lower(short_code)) where short_code <> '';
alter table public.orders add column if not exists printed_at timestamptz;          -- pre-bill printed for the table
alter table public.pos_bills add column if not exists nc boolean not null default false,
                             add column if not exists nc_reason text not null default '',
                             add column if not exists customer_id uuid references public.customers(id) on delete set null,
                             add column if not exists visit_id uuid references public.visits(id) on delete set null,
                             add column if not exists points_used int not null default 0,
                             add column if not exists points_value numeric(12,2) not null default 0;

create table if not exists public.pos_voids (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id    uuid references public.orders(id) on delete set null,
  table_label text not null default '',
  item_name   text not null,
  qty         int not null,
  amount      numeric(12,2) not null default 0,
  reason      text not null default '',
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now()
);
create index if not exists pos_voids_biz on public.pos_voids (business_id, created_at);
alter table public.pos_voids enable row level security;
drop policy if exists pos_voids_read on public.pos_voids;
create policy pos_voids_read on public.pos_voids for select using (public.is_member(business_id) or public.is_staff());
revoke insert, update, delete on public.pos_voids from anon, authenticated;

-- ---------------------------------------------------------------- dish options priced on the server
-- o = [[group index, choice index], …] → {unit, label, opts}
create or replace function public.pos_item_opts(it public.menu_items, o jsonb) returns jsonb
language plpgsql stable set search_path = public as $$
declare g jsonb; gi int; ci int; pick jsonb; n int; unit numeric := it.price; label text := ''; opts jsonb := '[]';
begin
  if jsonb_typeof(o) <> 'array' then o := '[]'; end if;
  if exists (select 1 from jsonb_array_elements(o) x where (x->>0)::int >= coalesce(jsonb_array_length(it.options), 0) or (x->>0)::int < 0) then
    raise exception 'An option for "%" changed. Add it again.', it.name; end if;
  for gi in 0 .. coalesce(jsonb_array_length(it.options), 0) - 1 loop
    g := it.options->gi;
    select coalesce(jsonb_agg(x), '[]') into pick from jsonb_array_elements(o) x where (x->>0)::int = gi;
    n := jsonb_array_length(pick);
    if n < coalesce((g->>'min')::int, 0) then raise exception 'Choose % for "%"', lower(g->>'n'), it.name; end if;
    if n > coalesce((g->>'max')::int, 1) then raise exception 'Too many choices in % for "%"', lower(g->>'n'), it.name; end if;
    for ci in select distinct (x->>1)::int from jsonb_array_elements(pick) x loop
      if g->'c'->ci is null then raise exception 'An option for "%" changed. Add it again.', it.name; end if;
      unit := unit + coalesce((g->'c'->ci->>'p')::numeric, 0);
      label := label || case when label = '' then '' else ', ' end || (g->'c'->ci->>'n');
      opts := opts || jsonb_build_object('g', g->>'n', 'c', g->'c'->ci->>'n', 'p', coalesce((g->'c'->ci->>'p')::numeric, 0));
    end loop;
  end loop;
  return jsonb_build_object('unit', unit, 'label', label, 'opts', opts);
end $$;

-- ---------------------------------------------------------------- KOT with options
create or replace function public.pos_kot(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dining_tables; v_kind text := coalesce(nullif(p->>'kind',''), 'dine_in'); v_ref text := nullif(p->>'ref',''); v_no int; v_order uuid;
        v_total numeric := 0; v_count int := 0; r record; it public.menu_items; v_label text; po jsonb;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if v_kind not in ('dine_in','takeaway','delivery') then raise exception 'Unknown order type'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Add at least one item'; end if;
  if jsonb_array_length(p->'items') > 60 then raise exception 'Too many items in one KOT'; end if;
  if v_kind = 'dine_in' and v_ref is null then
    select * into t from public.dining_tables where id = nullif(p->>'table_id','')::uuid and business_id = p_business;
    if t.id is null then raise exception 'Pick a table'; end if;
  end if;
  select coalesce(max(order_no), 0) + 1 into v_no from public.orders where business_id = p_business and created_at >= date_trunc('day', now());
  if t.id is null and v_ref is null then v_ref := v_kind || ':' || to_char(now() at time zone 'Asia/Kolkata', 'YYMMDD') || ':' || v_no; end if;
  if t.id is null and not exists (select 1 from public.orders where business_id = p_business and pos_ref = v_ref and bill_id is null and status <> 'cancelled') and nullif(p->>'ref','') is not null then
    raise exception 'This order was already billed';
  end if;
  v_label := case when t.id is not null then t.label
                  else coalesce((select table_label from public.orders where business_id = p_business and pos_ref = v_ref order by created_at limit 1), initcap(v_kind) || ' #' || v_no) end;
  insert into public.orders (business_id, order_no, table_id, table_label, customer_name, customer_phone, note, token, status, source, kind, pos_ref)
  values (p_business, v_no, t.id, v_label, left(trim(coalesce(p->>'customer_name','')), 60), left(regexp_replace(coalesce(p->>'customer_phone',''), '\D', '', 'g'), 15),
          left(trim(coalesce(p->>'note','')), 300), replace(gen_random_uuid()::text, '-', ''), 'preparing', 'pos', v_kind, v_ref)
  returning id into v_order;
  for r in select (e->>'item_id')::uuid as id, greatest(1, least(99, coalesce((e->>'qty')::int, 1))) as qty, left(trim(coalesce(e->>'note','')), 120) as note, coalesce(e->'o', '[]'::jsonb) as o
           from jsonb_array_elements(p->'items') e loop
    select * into it from public.menu_items where id = r.id and business_id = p_business;
    if it.id is null then raise exception 'An item is no longer on the menu'; end if;
    po := public.pos_item_opts(it, r.o);
    insert into public.order_items (order_id, business_id, item_id, name, price, qty, food_type, note, options)
    values (v_order, p_business, it.id, it.name || case when po->>'label' <> '' then ' (' || (po->>'label') || ')' else '' end, (po->>'unit')::numeric, r.qty, it.food_type, r.note, po->'opts');
    v_total := v_total + (po->>'unit')::numeric * r.qty; v_count := v_count + r.qty;
  end loop;
  update public.orders set total = v_total, item_count = v_count where id = v_order;
  return jsonb_build_object('order_id', v_order, 'order_no', v_no, 'ref', v_ref, 'label', v_label, 'total', v_total);
end $$;

-- ---------------------------------------------------------------- cancel a sent item (reason kept)
drop function if exists public.pos_remove_item(uuid, int);
create or replace function public.pos_remove_item(p_item uuid, p_qty int default null, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.order_items; o public.orders; n int;
begin
  select * into i from public.order_items where id = p_item;
  select * into o from public.orders where id = i.order_id;
  if o.id is null or not public.can_use(o.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if o.bill_id is not null then raise exception 'Already billed'; end if;
  if length(trim(coalesce(p_reason, ''))) < 2 then raise exception 'Say why it is cancelled'; end if;
  n := case when p_qty is null or p_qty >= i.qty then i.qty else greatest(1, p_qty) end;
  if n >= i.qty then delete from public.order_items where id = i.id; else update public.order_items set qty = qty - n where id = i.id; end if;
  insert into public.pos_voids (business_id, order_id, table_label, item_name, qty, amount, reason, created_by)
  values (o.business_id, o.id, o.table_label, i.name, n, i.price * n, left(trim(p_reason), 120), auth.uid());
  update public.orders set total = coalesce((select sum(price * qty) from public.order_items where order_id = o.id), 0),
         item_count = coalesce((select sum(qty) from public.order_items where order_id = o.id), 0), updated_at = now() where id = o.id;
  update public.orders set status = 'cancelled' where id = o.id and item_count = 0;
  return jsonb_build_object('ok', true, 'removed', n);
end $$;
revoke execute on function public.pos_remove_item(uuid, int, text) from public, anon;
grant execute on function public.pos_remove_item(uuid, int, text) to authenticated;

-- ---------------------------------------------------------------- "bill printed" state for a table / takeaway
create or replace function public.pos_mark_printed(p_business uuid, p_table uuid, p_ref text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  update public.orders set printed_at = now() where business_id = p_business and bill_id is null and status <> 'cancelled' and created_at > now() - interval '24 hours'
    and ((p_table is not null and table_id = p_table) or (p_ref is not null and pos_ref = p_ref));
end $$;

-- ---------------------------------------------------------------- split part of a table's order into its own bill
-- items: [{id: order_item id, qty}] → those quantities move to a new open order "T4 · split"; bill it with its ref
create or replace function public.pos_split(p_business uuid, p_table uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dining_tables; v_order uuid; v_ref text; v_no int; r record; i public.order_items; n int; moved int := 0; v_label text; k int;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  select * into t from public.dining_tables where id = p_table and business_id = p_business;
  if t.id is null then raise exception 'Pick a table'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Pick the items for this bill'; end if;
  select coalesce(max(order_no), 0) + 1 into v_no from public.orders where business_id = p_business and created_at >= date_trunc('day', now());
  k := 1 + (select count(distinct pos_ref) from public.orders where business_id = p_business and pos_ref like 'split:%' and table_label like t.label || ' · split%' and created_at > now() - interval '24 hours');
  v_ref := 'split:' || replace(gen_random_uuid()::text, '-', '');
  v_label := t.label || ' · split ' || k;
  insert into public.orders (business_id, order_no, table_id, table_label, token, status, source, kind, pos_ref)
  values (p_business, v_no, null, v_label, replace(gen_random_uuid()::text, '-', ''), 'preparing', 'pos', 'dine_in', v_ref) returning id into v_order;
  for r in select (e->>'id')::uuid id, greatest(0, coalesce((e->>'qty')::int, 0)) qty from jsonb_array_elements(p_items) e loop
    continue when r.qty = 0;
    select oi.* into i from public.order_items oi join public.orders o on o.id = oi.order_id
     where oi.id = r.id and o.business_id = p_business and o.table_id = p_table and o.bill_id is null and o.status <> 'cancelled';
    if i.id is null then raise exception 'An item is no longer on this table'; end if;
    n := least(r.qty, i.qty);
    if n >= i.qty then update public.order_items set order_id = v_order where id = i.id;
    else update public.order_items set qty = qty - n where id = i.id;
         insert into public.order_items (order_id, business_id, item_id, name, price, qty, food_type, note, options) values (v_order, p_business, i.item_id, i.name, i.price, n, i.food_type, i.note, i.options); end if;
    moved := moved + n;
  end loop;
  if moved = 0 then raise exception 'Pick the items for this bill'; end if;
  update public.orders o set total = coalesce((select sum(price * qty) from public.order_items where order_id = o.id), 0),
         item_count = coalesce((select sum(qty) from public.order_items where order_id = o.id), 0), updated_at = now()
   where o.business_id = p_business and (o.id = v_order or (o.table_id = p_table and o.bill_id is null and o.status <> 'cancelled'));
  update public.orders set status = 'cancelled' where business_id = p_business and table_id = p_table and bill_id is null and item_count = 0 and status <> 'cancelled';
  return jsonb_build_object('ref', v_ref, 'label', v_label, 'items', moved);
end $$;

-- ---------------------------------------------------------------- bill: categories, NC, customer visit, points
create or replace function public.pos_bill(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ms public.menu_settings; v_ids uuid[]; v_items jsonb; v_sub numeric; v_disc numeric; v_serv numeric; v_tax numeric := 0; v_base numeric; v_total numeric; v_round numeric;
        v_paid numeric := 0; v_pay jsonb := '[]'; e jsonb; v_no int; v_bill uuid; v_label text; v_table uuid; v_kind text; v_name text; v_phone text; v_status text;
        v_nc boolean := coalesce((p->>'nc')::boolean, false); v_ncr text := left(trim(coalesce(p->>'nc_reason', '')), 120);
        b public.businesses; lp public.loyalty_programs; c public.customers; v_pts int := greatest(0, coalesce((p->>'points_use')::int, 0)); v_pval numeric := 0; v_max int; v_visit uuid;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  select * into ms from public.menu_settings where business_id = p_business;
  select * into b from public.businesses where id = p_business;
  select array_agg(o.id order by o.created_at), (array_agg(o.table_label order by o.created_at))[1], (array_agg(o.table_id order by o.created_at))[1], (array_agg(o.kind order by o.created_at))[1],
         coalesce(nullif(trim(p->>'customer_name'),''), max(nullif(o.customer_name,''))), coalesce(nullif(regexp_replace(coalesce(p->>'customer_phone',''), '\D', '', 'g'),''), max(nullif(o.customer_phone,'')))
    into v_ids, v_label, v_table, v_kind, v_name, v_phone
    from public.orders o
   where o.business_id = p_business and o.bill_id is null and o.status <> 'cancelled' and o.created_at > now() - interval '24 hours'
     and ((nullif(p->>'table_id','') is not null and o.table_id = (p->>'table_id')::uuid) or (nullif(p->>'ref','') is not null and o.pos_ref = p->>'ref'));
  if v_ids is null then raise exception 'Nothing to bill'; end if;
  select jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'price', price, 'amount', qty * price, 'cat', cat) order by name), sum(qty * price)
    into v_items, v_sub from (select i.name, i.price, sum(i.qty) qty,
                                     coalesce((select mc.name from public.menu_items mi join public.menu_categories mc on mc.id = mi.category_id where mi.id = i.item_id), 'Other') cat
                                from public.order_items i where i.order_id = any(v_ids) group by i.name, i.price, i.item_id) x;
  v_sub := coalesce(v_sub, 0);
  if v_sub <= 0 then raise exception 'Nothing to bill'; end if;
  if v_nc and length(v_ncr) < 2 then raise exception 'Say why this bill is complimentary'; end if;

  -- customer (any bill with a phone number): find or add, for the customer list, visits and points
  if length(coalesce(v_phone, '')) >= 10 then
    v_phone := public.norm_phone(v_phone, b.country_code);
    select * into c from public.customers where business_id = p_business and phone = v_phone;
    if c.id is null then
      insert into public.customers (business_id, name, phone, tags) values (p_business, coalesce(nullif(trim(v_name), ''), 'Guest'), v_phone, '{New}') returning * into c;
    elsif nullif(trim(coalesce(p->>'customer_name','')), '') is not null and c.name in ('Guest', '') then
      update public.customers set name = trim(p->>'customer_name') where id = c.id returning * into c;
    end if;
    v_name := coalesce(nullif(trim(v_name), ''), c.name);
  elsif v_pts > 0 then raise exception 'Enter the customer''s mobile to use points';
  end if;

  v_disc := case when v_nc then v_sub
                 when p->>'discount_type' = 'percent' then round(v_sub * least(100, greatest(0, coalesce((p->>'discount')::numeric, 0))) / 100, 2)
                 else least(v_sub, greatest(0, coalesce((p->>'discount')::numeric, 0))) end;
  -- loyalty points pay part of the bill (same limits as the counter)
  if v_pts > 0 and not v_nc then
    select * into lp from public.loyalty_programs where business_id = p_business;
    if not coalesce(lp.points_enabled, false) or not public.has_module(p_business, 'loyalty') then raise exception 'Loyalty points are switched off'; end if;
    if c.points < lp.points_min_redeem then raise exception 'Points can be used from % points (they have %)', lp.points_min_redeem, c.points; end if;
    v_max := least(c.points, floor((v_sub - v_disc) * lp.points_max_pct / 100.0 / lp.point_value)::int);
    if v_pts > v_max then raise exception 'At most % points on this bill', v_max; end if;
    v_pval := round(v_pts * lp.point_value, 2);
    v_disc := v_disc + v_pval;
  else v_pts := 0; end if;

  v_serv := case when v_nc then 0 else round((v_sub - v_disc) * coalesce(ms.service_charge, 0) / 100, 2) end;
  v_base := v_sub - v_disc + v_serv;
  if coalesce(ms.gst_rate, 0) > 0 and not v_nc then
    if coalesce(ms.gst_inclusive, false) then v_tax := round(v_base - v_base / (1 + ms.gst_rate / 100), 2); v_total := v_base;
    else v_tax := round(v_base * ms.gst_rate / 100, 2); v_total := v_base + v_tax; end if;
  else v_total := v_base; end if;
  v_round := round(v_total) - v_total; v_total := round(v_total);
  if not coalesce((p->>'unpaid')::boolean, false) and not v_nc then
    for e in select * from jsonb_array_elements(coalesce(p->'payments', '[]')) loop
      if coalesce((e->>'amount')::numeric, 0) > 0 then
        if e->>'mode' not in ('cash','upi','card') then raise exception 'Payment mode must be cash, UPI or card'; end if;
        v_pay := v_pay || jsonb_build_object('mode', e->>'mode', 'amount', round((e->>'amount')::numeric, 2), 'at', now());
        v_paid := v_paid + round((e->>'amount')::numeric, 2);
      end if;
    end loop;
  end if;
  if v_paid > v_total then raise exception 'Payment is more than the bill (₹%)', v_total; end if;
  v_status := case when v_paid >= v_total then 'paid' when v_paid > 0 then 'partial' else 'unpaid' end;
  perform pg_advisory_xact_lock(hashtext('pos_bill_no:' || p_business));
  select coalesce(max(bill_no), 0) + 1 into v_no from public.pos_bills where business_id = p_business;
  insert into public.pos_bills (business_id, bill_no, table_id, table_label, kind, customer_name, customer_phone, items, subtotal, discount, service, tax_rate, tax, round_off, total, paid, due, payments, status, note, created_by,
                                nc, nc_reason, customer_id, points_used, points_value)
  values (p_business, v_no, v_table, v_label, v_kind, left(coalesce(v_name,''), 60), left(coalesce(v_phone,''), 15), v_items, v_sub, v_disc, v_serv, case when v_nc then 0 else coalesce(ms.gst_rate, 0) end, v_tax, v_round, v_total, v_paid, v_total - v_paid, v_pay, v_status,
          left(coalesce(p->>'note',''), 200), auth.uid(), v_nc, case when v_nc then v_ncr else '' end, c.id, v_pts, v_pval)
  returning id into v_bill;
  update public.orders set bill_id = v_bill, status = 'served', updated_at = now() where id = any(v_ids);

  -- the visit (earns points through the visits trigger) and points used
  if c.id is not null and not v_nc then
    if v_pts > 0 then
      update public.customers set points = points - v_pts where id = c.id and points >= v_pts;
      if not found then raise exception 'They don''t have that many points any more'; end if;
    end if;
    insert into public.visits (business_id, customer_id, gross, discount, net, created_by, points_used, points_value)
    values (p_business, c.id, v_total + v_pval, v_pval, v_total, auth.uid(), v_pts, v_pval) returning id into v_visit;
    if v_pts > 0 then
      insert into public.points_ledger (business_id, customer_id, delta, kind, visit_id, note, created_by)
      values (p_business, c.id, -v_pts, 'redeem', v_visit, '₹' || v_pval || ' off POS bill ' || v_no, auth.uid());
    end if;
    select * into lp from public.loyalty_programs where business_id = p_business;
    update public.customers set visits = visits + 1, spend = spend + v_total, last_visit = now(),
           stamps = case when coalesce(lp.enabled, false) and public.has_module(p_business, 'loyalty') then least(coalesce(stamps, 0) + 1, coalesce(lp.stamps, 10)) else stamps end
     where id = c.id;
    update public.pos_bills set visit_id = v_visit where id = v_bill;
  end if;
  return (select to_jsonb(x) || jsonb_build_object('points_earned', coalesce((select points_earned from public.visits where id = v_visit), 0),
                                                   'points_after', (select points from public.customers where id = c.id))
            from public.pos_bills x where x.id = v_bill);
end $$;

-- cancelling a bill also takes back its visit and gives back points used
create or replace function public.pos_bill_void(p_bill uuid, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.pos_bills; v public.visits;
begin
  select * into b from public.pos_bills where id = p_bill;
  if b.id is null or not public.can_use(b.business_id, 'menu') or not exists (select 1 from public.business_members m where m.business_id = b.business_id and m.user_id = auth.uid() and m.role in ('owner','admin')) and not public.is_staff() then
    raise exception 'Only the owner can cancel a bill';
  end if;
  if b.status = 'void' then return jsonb_build_object('ok', true); end if;
  update public.pos_bills set status = 'void', due = 0, note = left(trim(note || ' Cancelled: ' || coalesce(p_reason,'')), 300), updated_at = now() where id = b.id;
  if b.visit_id is not null then
    select * into v from public.visits where id = b.visit_id;
    if v.id is not null then
      update public.customers set points = greatest(0, points - v.points_earned + b.points_used), points_earned = greatest(0, points_earned - v.points_earned),
             visits = greatest(0, visits - 1), spend = greatest(0, spend - v.net) where id = v.customer_id;
      if v.points_earned > 0 or b.points_used > 0 then
        insert into public.points_ledger (business_id, customer_id, delta, kind, note, created_by)
        values (b.business_id, v.customer_id, b.points_used - v.points_earned, 'adjust', 'POS bill ' || b.bill_no || ' cancelled', auth.uid());
      end if;
      delete from public.visits where id = v.id;
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- day-end report
create or replace function public.pos_day_report(p_business uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if p_to < p_from or p_to - p_from > 92 then raise exception 'Pick up to 3 months'; end if;
  with bl as (select * from public.pos_bills where business_id = p_business and (created_at at time zone 'Asia/Kolkata')::date between p_from and p_to),
       ok as (select * from bl where status <> 'void'),
       it as (select x->>'name' name, coalesce(x->>'cat', 'Other') cat, (x->>'qty')::numeric qty, (x->>'amount')::numeric amt from ok cross join jsonb_array_elements(ok.items) x where not ok.nc),
       pay as (select p->>'mode' mode, (p->>'amount')::numeric amt from bl cross join jsonb_array_elements(bl.payments) p where bl.status <> 'void')
  select jsonb_build_object(
    'bills', (select count(*) from ok where not nc), 'gross', (select coalesce(sum(subtotal), 0) from ok where not nc),
    'discount', (select coalesce(sum(discount), 0) from ok where not nc), 'points_value', (select coalesce(sum(points_value), 0) from ok),
    'service', (select coalesce(sum(service), 0) from ok), 'tax', (select coalesce(sum(tax), 0) from ok), 'round_off', (select coalesce(sum(round_off), 0) from ok),
    'net', (select coalesce(sum(total), 0) from ok), 'due', (select coalesce(sum(due), 0) from ok), 'avg', (select coalesce(round(avg(total)), 0) from ok where not nc),
    'covers_customers', (select count(distinct customer_id) from ok where customer_id is not null),
    'nc', jsonb_build_object('count', (select count(*) from ok where nc), 'amount', (select coalesce(sum(subtotal), 0) from ok where nc),
                             'list', coalesce((select jsonb_agg(jsonb_build_object('no', bill_no, 'label', table_label, 'amount', subtotal, 'reason', nc_reason) order by bill_no) from ok where nc), '[]')),
    'cancelled', jsonb_build_object('count', (select count(*) from bl where status = 'void'), 'amount', (select coalesce(sum(total), 0) from bl where status = 'void'),
                                    'list', coalesce((select jsonb_agg(jsonb_build_object('no', bill_no, 'label', table_label, 'amount', total, 'note', note) order by bill_no) from bl where status = 'void'), '[]')),
    'by_mode', coalesce((select jsonb_object_agg(mode, amt) from (select mode, sum(amt) amt from pay group by mode) z), '{}'),
    'by_kind', coalesce((select jsonb_object_agg(kind, jsonb_build_object('bills', n, 'amount', amt)) from (select kind, count(*) n, sum(total) amt from ok where not nc group by kind) z), '{}'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'cat', cat, 'qty', qty, 'amount', amt) order by amt desc) from (select name, cat, sum(qty) qty, sum(amt) amt from it group by name, cat) z), '[]'),
    'cats', coalesce((select jsonb_agg(jsonb_build_object('cat', cat, 'qty', qty, 'amount', amt) order by amt desc) from (select cat, sum(qty) qty, sum(amt) amt from it group by cat) z), '[]'),
    'hours', coalesce((select jsonb_agg(jsonb_build_object('h', h, 'bills', n, 'amount', amt) order by h) from (select extract(hour from created_at at time zone 'Asia/Kolkata')::int h, count(*) n, sum(total) amt from ok where not nc group by 1) z), '[]'),
    'voids', coalesce((select jsonb_agg(jsonb_build_object('item', item_name, 'qty', qty, 'amount', amount, 'reason', reason, 'label', table_label, 'at', created_at) order by created_at)
                       from public.pos_voids where business_id = p_business and (created_at at time zone 'Asia/Kolkata')::date between p_from and p_to), '[]'))
  into v;
  return v;
end $$;

do $$ declare f text; begin
  foreach f in array array['pos_kot(uuid,jsonb)', 'pos_mark_printed(uuid,uuid,text)', 'pos_split(uuid,uuid,jsonb)', 'pos_bill(uuid,jsonb)', 'pos_bill_void(uuid,text)', 'pos_day_report(uuid,date,date)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke execute on function public.pos_item_opts(public.menu_items, jsonb) from public, anon;
grant execute on function public.pos_item_opts(public.menu_items, jsonb) to authenticated;
