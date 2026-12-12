-- Zomato / Swiggy orders in the POS (manual entry today; built so an automatic feed can drop orders into the same tables later).
--   * menu_settings.channels: {"zomato":{"on":true,"commission":25}, "swiggy":{...}}  (commission % before 18% GST on it)
--   * orders.channel / channel_ref: platform and its order number (kind stays 'delivery')
--   * pos_bills.channel / channel_ref / commission / payout / settled_at: what the platform owes and when it paid out
--   * Platform bills: no service charge and no GST on the restaurant bill (the platform collects and pays 5% GST under section 9(5)).
--     The bill is paid by the platform (payment mode 'zomato' / 'swiggy'), commission = rate% of the bill + 18% GST.

alter table public.menu_settings add column if not exists channels jsonb not null default '{}';
alter table public.orders add column if not exists channel text;
alter table public.orders add column if not exists channel_ref text;
alter table public.orders drop constraint if exists orders_channel_chk;
alter table public.orders add constraint orders_channel_chk check (channel is null or channel in ('zomato','swiggy'));
create index if not exists orders_channel_ref on public.orders (business_id, channel, channel_ref) where channel is not null;
alter table public.pos_bills add column if not exists channel text;
alter table public.pos_bills add column if not exists channel_ref text;
alter table public.pos_bills add column if not exists commission numeric not null default 0;
alter table public.pos_bills add column if not exists payout numeric;
alter table public.pos_bills add column if not exists settled_at timestamptz;
create index if not exists pos_bills_channel on public.pos_bills (business_id, channel, settled_at) where channel is not null;

-- ---------------------------------------------------------------- KOT: same as 067 plus platform orders
create or replace function public.pos_kot(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.dining_tables; v_kind text := coalesce(nullif(p->>'kind',''), 'dine_in'); v_ref text := nullif(p->>'ref',''); v_no int; v_order uuid;
        v_total numeric := 0; v_count int := 0; r record; it public.menu_items; v_label text; po jsonb;
        v_ch text := nullif(p->>'channel',''); v_cref text := left(upper(regexp_replace(coalesce(p->>'channel_ref',''), '[^A-Za-z0-9-]', '', 'g')), 24);
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if v_kind not in ('dine_in','takeaway','delivery') then raise exception 'Unknown order type'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Add at least one item'; end if;
  if jsonb_array_length(p->'items') > 60 then raise exception 'Too many items in one KOT'; end if;
  -- a later KOT on an open platform order keeps its platform
  if v_ref is not null then
    select channel, channel_ref into v_ch, v_cref from public.orders where business_id = p_business and pos_ref = v_ref and channel is not null order by created_at limit 1;
    if not found then v_ch := null; v_cref := ''; end if;
  elsif v_ch is not null then
    if v_ch not in ('zomato','swiggy') then raise exception 'Unknown delivery app'; end if;
    if length(v_cref) < 3 then raise exception 'Enter the % order number', initcap(v_ch); end if;
    if exists (select 1 from public.orders where business_id = p_business and channel = v_ch and channel_ref = v_cref and status <> 'cancelled' and created_at > now() - interval '3 days') then
      raise exception '% order % is already in the POS', initcap(v_ch), v_cref;
    end if;
    v_kind := 'delivery';
  end if;
  if v_kind = 'dine_in' and v_ref is null then
    select * into t from public.dining_tables where id = nullif(p->>'table_id','')::uuid and business_id = p_business;
    if t.id is null then raise exception 'Pick a table'; end if;
  end if;
  select coalesce(max(order_no), 0) + 1 into v_no from public.orders where business_id = p_business and created_at >= date_trunc('day', now());
  if t.id is null and v_ref is null then
    v_ref := case when v_ch is not null then v_ch || ':' || v_cref || ':' || to_char(now() at time zone 'Asia/Kolkata', 'YYMMDD')
                  else v_kind || ':' || to_char(now() at time zone 'Asia/Kolkata', 'YYMMDD') || ':' || v_no end;
  end if;
  if t.id is null and not exists (select 1 from public.orders where business_id = p_business and pos_ref = v_ref and bill_id is null and status <> 'cancelled') and nullif(p->>'ref','') is not null then
    raise exception 'This order was already billed';
  end if;
  v_label := case when t.id is not null then t.label
                  else coalesce((select table_label from public.orders where business_id = p_business and pos_ref = v_ref order by created_at limit 1),
                                case when v_ch is not null then initcap(v_ch) || ' #' || v_cref else initcap(v_kind) || ' #' || v_no end) end;
  insert into public.orders (business_id, order_no, table_id, table_label, customer_name, customer_phone, note, token, status, source, kind, pos_ref, channel, channel_ref)
  values (p_business, v_no, t.id, v_label, left(trim(coalesce(p->>'customer_name','')), 60), left(regexp_replace(coalesce(p->>'customer_phone',''), '\D', '', 'g'), 15),
          left(trim(coalesce(p->>'note','')), 300), replace(gen_random_uuid()::text, '-', ''), 'preparing', 'pos', v_kind, v_ref, v_ch, nullif(v_cref, ''))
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
  return jsonb_build_object('order_id', v_order, 'order_no', v_no, 'ref', v_ref, 'label', v_label, 'total', v_total, 'channel', v_ch);
end $$;

-- ---------------------------------------------------------------- bill a platform order (paid by the platform)
-- p: {ref, discount?}  discount = restaurant-funded offer on the platform
create or replace function public.pos_channel_bill(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ch text; v_cref text; v_bill jsonb; bl public.pos_bills; v_total numeric; v_rate numeric; v_comm numeric;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  select channel, channel_ref into v_ch, v_cref from public.orders
   where business_id = p_business and pos_ref = p->>'ref' and bill_id is null and status <> 'cancelled' and channel is not null order by created_at limit 1;
  if v_ch is null then raise exception 'This is not an open Zomato or Swiggy order'; end if;
  v_bill := public.pos_bill(p_business, jsonb_build_object('ref', p->>'ref', 'discount', coalesce((p->>'discount')::numeric, 0), 'discount_type', 'amount', 'unpaid', true,
                                                           'note', initcap(v_ch) || ' order ' || coalesce(v_cref, '')));
  select * into bl from public.pos_bills where id = (v_bill->>'id')::uuid;
  v_total := round(bl.subtotal - bl.discount);
  select coalesce((ms.channels -> v_ch ->> 'commission')::numeric, 0) into v_rate from public.menu_settings ms where business_id = p_business;
  v_comm := round(v_total * least(60, greatest(0, coalesce(v_rate, 0))) / 100 * 1.18, 2);
  update public.pos_bills set service = 0, tax = 0, tax_rate = 0, round_off = v_total - (bl.subtotal - bl.discount), total = v_total, paid = v_total, due = 0, status = 'paid',
         payments = jsonb_build_array(jsonb_build_object('mode', v_ch, 'amount', v_total, 'at', now())),
         channel = v_ch, channel_ref = v_cref, commission = v_comm, payout = v_total - v_comm, updated_at = now()
   where id = bl.id returning * into bl;
  return to_jsonb(bl);
end $$;

-- ---------------------------------------------------------------- platform payouts: summary and "payout received"
create or replace function public.pos_channel_report(p_business uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer stable set search_path = public as $$
begin
  if not (public.is_member(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'range', coalesce((select jsonb_object_agg(channel, jsonb_build_object('bills', n, 'sales', s, 'commission', c, 'payout', po)) from (
        select channel, count(*) n, sum(total) s, sum(commission) c, sum(payout) po from public.pos_bills
         where business_id = p_business and channel is not null and status <> 'void'
           and (created_at at time zone 'Asia/Kolkata')::date between p_from and p_to group by channel) z), '{}'),
    'pending', coalesce((select jsonb_object_agg(channel, jsonb_build_object('bills', n, 'payout', po, 'oldest', d)) from (
        select channel, count(*) n, sum(payout) po, min((created_at at time zone 'Asia/Kolkata')::date) d from public.pos_bills
         where business_id = p_business and channel is not null and status <> 'void' and settled_at is null group by channel) z), '{}'));
end $$;

create or replace function public.pos_channel_settle(p_business uuid, p_channel text, p_upto date) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if p_channel not in ('zomato','swiggy') then raise exception 'Unknown delivery app'; end if;
  update public.pos_bills set settled_at = now(), updated_at = now()
   where business_id = p_business and channel = p_channel and status <> 'void' and settled_at is null and (created_at at time zone 'Asia/Kolkata')::date <= p_upto;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.pos_kot(uuid, jsonb), public.pos_channel_bill(uuid, jsonb), public.pos_channel_report(uuid, date, date), public.pos_channel_settle(uuid, text, date) from public, anon;
grant execute on function public.pos_kot(uuid, jsonb), public.pos_channel_bill(uuid, jsonb), public.pos_channel_report(uuid, date, date), public.pos_channel_settle(uuid, text, date) to authenticated;
