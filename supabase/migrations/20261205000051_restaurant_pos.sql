-- Restaurant POS: staff take orders at tables (or takeaway / delivery), send KOTs to the kitchen, and make the bill
-- (discount, service charge, GST, round-off, cash / UPI / card / split, or keep unpaid). Builds on the QR menu tables:
-- each KOT is an order (source 'pos'); QR orders from the same table join that table's bill.

alter table public.orders add column if not exists source text not null default 'qr';
alter table public.orders add column if not exists kind text not null default 'dine_in';
alter table public.orders add column if not exists pos_ref text;          -- groups the KOTs of one open takeaway / delivery
alter table public.orders add column if not exists bill_id uuid;
alter table public.orders drop constraint if exists orders_source_chk;
alter table public.orders add constraint orders_source_chk check (source in ('qr','pos'));
alter table public.orders drop constraint if exists orders_kind_chk;
alter table public.orders add constraint orders_kind_chk check (kind in ('dine_in','takeaway','delivery'));
alter table public.order_items add column if not exists note text not null default '';

alter table public.menu_settings add column if not exists gst_rate numeric(4,2) not null default 0;
alter table public.menu_settings add column if not exists gst_inclusive boolean not null default false;
alter table public.menu_settings add column if not exists service_charge numeric(4,2) not null default 0;
alter table public.menu_settings add column if not exists gstin text not null default '';
alter table public.menu_settings add column if not exists bill_footer text not null default '';
alter table public.menu_settings drop constraint if exists menu_settings_gst_chk;
alter table public.menu_settings add constraint menu_settings_gst_chk check (gst_rate in (0, 5, 12, 18, 28) and service_charge between 0 and 20);

create table if not exists public.pos_bills (
  id             uuid primary key default gen_random_uuid(),
  business_id    uuid not null references public.businesses(id) on delete cascade,
  bill_no        int not null,
  table_id       uuid references public.dining_tables(id) on delete set null,
  table_label    text not null default '',
  kind           text not null default 'dine_in',
  customer_name  text not null default '',
  customer_phone text not null default '',
  items          jsonb not null default '[]',     -- [{name, qty, price, amount}]
  subtotal       numeric(12,2) not null default 0,
  discount       numeric(12,2) not null default 0,
  service        numeric(12,2) not null default 0,
  tax_rate       numeric(4,2) not null default 0,
  tax            numeric(12,2) not null default 0,
  round_off      numeric(6,2) not null default 0,
  total          numeric(12,2) not null default 0,
  paid           numeric(12,2) not null default 0,
  due            numeric(12,2) not null default 0,
  payments       jsonb not null default '[]',     -- [{mode, amount, at}]
  status         text not null default 'paid' check (status in ('paid','partial','unpaid','void')),
  note           text not null default '',
  created_by     uuid,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (business_id, bill_no)
);
create index if not exists pos_bills_biz_time on public.pos_bills (business_id, created_at desc);
alter table public.pos_bills enable row level security;
drop policy if exists pos_bills_read on public.pos_bills;
create policy pos_bills_read on public.pos_bills for select using (public.is_member(business_id) or public.is_staff());
revoke insert, update, delete on public.pos_bills from anon, authenticated;
alter table public.orders drop constraint if exists orders_bill_fk;
alter table public.orders add constraint orders_bill_fk foreign key (bill_id) references public.pos_bills(id) on delete set null;
create index if not exists orders_open_table on public.orders (business_id, table_id) where bill_id is null;

-- Send a KOT: adds the items as a new order (shown on the kitchen board as "Preparing").
-- p: {table_id?, kind?, ref?, items:[{item_id, qty, note?}], note?, customer_name?, customer_phone?}
create or replace function public.pos_kot(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dining_tables; v_kind text := coalesce(nullif(p->>'kind',''), 'dine_in'); v_ref text := nullif(p->>'ref',''); v_no int; v_order uuid;
        v_total numeric := 0; v_count int := 0; r record; it public.menu_items; v_label text;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if v_kind not in ('dine_in','takeaway','delivery') then raise exception 'Unknown order type'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Add at least one item'; end if;
  if jsonb_array_length(p->'items') > 60 then raise exception 'Too many items in one KOT'; end if;
  if v_kind = 'dine_in' then
    select * into t from public.dining_tables where id = nullif(p->>'table_id','')::uuid and business_id = p_business;
    if t.id is null then raise exception 'Pick a table'; end if;
  end if;
  select coalesce(max(order_no), 0) + 1 into v_no from public.orders where business_id = p_business and created_at >= date_trunc('day', now());
  if v_kind <> 'dine_in' and v_ref is null then v_ref := v_kind || ':' || to_char(now() at time zone 'Asia/Kolkata', 'YYMMDD') || ':' || v_no; end if;
  if v_kind <> 'dine_in' and not exists (select 1 from public.orders where business_id = p_business and pos_ref = v_ref and bill_id is null and status <> 'cancelled') and nullif(p->>'ref','') is not null then
    raise exception 'This order was already billed';
  end if;
  v_label := case when v_kind = 'dine_in' then t.label
                  else coalesce((select table_label from public.orders where business_id = p_business and pos_ref = v_ref order by created_at limit 1), initcap(v_kind) || ' #' || v_no) end;
  insert into public.orders (business_id, order_no, table_id, table_label, customer_name, customer_phone, note, token, status, source, kind, pos_ref)
  values (p_business, v_no, t.id, v_label, left(trim(coalesce(p->>'customer_name','')), 60), left(regexp_replace(coalesce(p->>'customer_phone',''), '\D', '', 'g'), 15),
          left(trim(coalesce(p->>'note','')), 300), replace(gen_random_uuid()::text, '-', ''), 'preparing', 'pos', v_kind, v_ref)
  returning id into v_order;
  for r in select (e->>'item_id')::uuid as id, greatest(1, least(99, coalesce((e->>'qty')::int, 1))) as qty, left(trim(coalesce(e->>'note','')), 120) as note from jsonb_array_elements(p->'items') e loop
    select * into it from public.menu_items where id = r.id and business_id = p_business;
    if it.id is null then raise exception 'An item is no longer on the menu'; end if;
    insert into public.order_items (order_id, business_id, item_id, name, price, qty, food_type, note) values (v_order, p_business, it.id, it.name, it.price, r.qty, it.food_type, r.note);
    v_total := v_total + it.price * r.qty; v_count := v_count + r.qty;
  end loop;
  update public.orders set total = v_total, item_count = v_count where id = v_order;
  return jsonb_build_object('order_id', v_order, 'order_no', v_no, 'ref', v_ref, 'label', v_label, 'total', v_total);
end $$;
revoke execute on function public.pos_kot(uuid, jsonb) from public, anon;
grant execute on function public.pos_kot(uuid, jsonb) to authenticated;

-- Remove (or reduce) an item that hasn't been billed yet
create or replace function public.pos_remove_item(p_item uuid, p_qty int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.order_items; o public.orders;
begin
  select * into i from public.order_items where id = p_item;
  select * into o from public.orders where id = i.order_id;
  if o.id is null or not public.can_use(o.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if o.bill_id is not null then raise exception 'Already billed'; end if;
  if p_qty is null or p_qty >= i.qty then delete from public.order_items where id = i.id; else update public.order_items set qty = qty - greatest(1, p_qty) where id = i.id; end if;
  update public.orders set total = coalesce((select sum(price * qty) from public.order_items where order_id = o.id), 0),
         item_count = coalesce((select sum(qty) from public.order_items where order_id = o.id), 0), updated_at = now() where id = o.id;
  update public.orders set status = 'cancelled' where id = o.id and item_count = 0;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.pos_remove_item(uuid, int) from public, anon;
grant execute on function public.pos_remove_item(uuid, int) to authenticated;

-- Move everything open on one table to another (joins if the other table is running)
create or replace function public.pos_move(p_business uuid, p_from uuid, p_to uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dining_tables; n int;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  select * into t from public.dining_tables where id = p_to and business_id = p_business;
  if t.id is null or p_from = p_to then raise exception 'Pick another table'; end if;
  update public.orders set table_id = t.id, table_label = t.label, updated_at = now()
   where business_id = p_business and table_id = p_from and bill_id is null and status <> 'cancelled' and created_at > now() - interval '24 hours';
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Nothing to move'; end if;
  return jsonb_build_object('moved', n, 'to', t.label);
end $$;
revoke execute on function public.pos_move(uuid, uuid, uuid) from public, anon;
grant execute on function public.pos_move(uuid, uuid, uuid) to authenticated;

-- Make the bill for a table (all its open orders, POS and QR) or an open takeaway / delivery.
-- p: {table_id? | ref?, discount?, discount_type? ('amount'|'percent'), payments:[{mode, amount}], unpaid?, customer_name?, customer_phone?, note?}
create or replace function public.pos_bill(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ms public.menu_settings; v_ids uuid[]; v_items jsonb; v_sub numeric; v_disc numeric; v_serv numeric; v_tax numeric := 0; v_base numeric; v_total numeric; v_round numeric;
        v_paid numeric := 0; v_pay jsonb := '[]'; e jsonb; v_no int; v_bill uuid; v_label text; v_table uuid; v_kind text; v_name text; v_phone text; v_status text;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  select * into ms from public.menu_settings where business_id = p_business;
  select array_agg(o.id order by o.created_at), (array_agg(o.table_label order by o.created_at))[1], (array_agg(o.table_id order by o.created_at))[1], (array_agg(o.kind order by o.created_at))[1],
         coalesce(nullif(trim(p->>'customer_name'),''), max(nullif(o.customer_name,''))), coalesce(nullif(regexp_replace(coalesce(p->>'customer_phone',''), '\D', '', 'g'),''), max(nullif(o.customer_phone,'')))
    into v_ids, v_label, v_table, v_kind, v_name, v_phone
    from public.orders o
   where o.business_id = p_business and o.bill_id is null and o.status <> 'cancelled' and o.created_at > now() - interval '24 hours'
     and ((nullif(p->>'table_id','') is not null and o.table_id = (p->>'table_id')::uuid) or (nullif(p->>'ref','') is not null and o.pos_ref = p->>'ref'));
  if v_ids is null then raise exception 'Nothing to bill'; end if;
  select jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'price', price, 'amount', qty * price) order by name), sum(qty * price)
    into v_items, v_sub from (select i.name, i.price, sum(i.qty) qty from public.order_items i where i.order_id = any(v_ids) group by i.name, i.price) x;
  v_sub := coalesce(v_sub, 0);
  if v_sub <= 0 then raise exception 'Nothing to bill'; end if;
  v_disc := case when p->>'discount_type' = 'percent' then round(v_sub * least(100, greatest(0, coalesce((p->>'discount')::numeric, 0))) / 100, 2)
                 else least(v_sub, greatest(0, coalesce((p->>'discount')::numeric, 0))) end;
  v_serv := round((v_sub - v_disc) * coalesce(ms.service_charge, 0) / 100, 2);
  v_base := v_sub - v_disc + v_serv;
  if coalesce(ms.gst_rate, 0) > 0 then
    if coalesce(ms.gst_inclusive, false) then v_tax := round(v_base - v_base / (1 + ms.gst_rate / 100), 2); v_total := v_base;
    else v_tax := round(v_base * ms.gst_rate / 100, 2); v_total := v_base + v_tax; end if;
  else v_total := v_base; end if;
  v_round := round(v_total) - v_total; v_total := round(v_total);
  if not coalesce((p->>'unpaid')::boolean, false) then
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
  insert into public.pos_bills (business_id, bill_no, table_id, table_label, kind, customer_name, customer_phone, items, subtotal, discount, service, tax_rate, tax, round_off, total, paid, due, payments, status, note, created_by)
  values (p_business, v_no, v_table, v_label, v_kind, left(coalesce(v_name,''), 60), left(coalesce(v_phone,''), 15), v_items, v_sub, v_disc, v_serv, coalesce(ms.gst_rate, 0), v_tax, v_round, v_total, v_paid, v_total - v_paid, v_pay, v_status, left(coalesce(p->>'note',''), 200), auth.uid())
  returning id into v_bill;
  update public.orders set bill_id = v_bill, status = 'served', updated_at = now() where id = any(v_ids);
  return (select to_jsonb(b) from public.pos_bills b where b.id = v_bill);
end $$;
revoke execute on function public.pos_bill(uuid, jsonb) from public, anon;
grant execute on function public.pos_bill(uuid, jsonb) to authenticated;

-- Collect a pending amount later, or cancel (void) a bill (owner/admin only for void)
create or replace function public.pos_bill_pay(p_bill uuid, p_mode text, p_amount numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.pos_bills; a numeric := round(coalesce(p_amount, 0), 2);
begin
  select * into b from public.pos_bills where id = p_bill;
  if b.id is null or not public.can_use(b.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if b.status = 'void' then raise exception 'This bill was cancelled'; end if;
  if p_mode not in ('cash','upi','card') then raise exception 'Payment mode must be cash, UPI or card'; end if;
  if a <= 0 or a > b.due then raise exception 'Amount must be between ₹1 and ₹%', b.due; end if;
  update public.pos_bills set paid = paid + a, due = due - a, payments = payments || jsonb_build_object('mode', p_mode, 'amount', a, 'at', now()),
    status = case when due - a <= 0 then 'paid' else 'partial' end, updated_at = now() where id = b.id;
  return (select to_jsonb(x) from public.pos_bills x where x.id = b.id);
end $$;
revoke execute on function public.pos_bill_pay(uuid, text, numeric) from public, anon;
grant execute on function public.pos_bill_pay(uuid, text, numeric) to authenticated;

create or replace function public.pos_bill_void(p_bill uuid, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare b public.pos_bills;
begin
  select * into b from public.pos_bills where id = p_bill;
  if b.id is null or not public.can_use(b.business_id, 'menu') or not exists (select 1 from public.business_members m where m.business_id = b.business_id and m.user_id = auth.uid() and m.role in ('owner','admin')) and not public.is_staff() then
    raise exception 'Only the owner can cancel a bill';
  end if;
  update public.pos_bills set status = 'void', due = 0, note = left(trim(note || ' Cancelled: ' || coalesce(p_reason,'')), 300), updated_at = now() where id = b.id;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.pos_bill_void(uuid, text) from public, anon;
grant execute on function public.pos_bill_void(uuid, text) to authenticated;
