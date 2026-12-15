-- Back of House Co as a third ordering partner (code 'boh'), next to Zomato and Swiggy: manual orders with its order
-- number, commission and payout, the official order receiver (channel-webhook ?ch=boh), reports.
-- New per-partner setting menu_settings.channels.<code>.gst_by_platform: true = the platform collects and pays GST
-- (section 9(5), Zomato/Swiggy default), so our bill has no GST; false = the restaurant's own GST stays on the bill
-- (Back of House Co default). Platform bills never carry a service charge.

create or replace function public.channel_name(p text) returns text language sql immutable as $$
  select case p when 'zomato' then 'Zomato' when 'swiggy' then 'Swiggy' when 'boh' then 'Back of House Co' else initcap(coalesce(p, '')) end
$$;

alter table public.orders drop constraint if exists orders_channel_chk;
alter table public.orders add constraint orders_channel_chk check (channel is null or channel in ('zomato','swiggy','boh'));
alter table public.channel_links drop constraint if exists channel_links_channel_check;
alter table public.channel_links add constraint channel_links_channel_check check (channel in ('zomato','swiggy','boh'));
alter table public.channel_inbox drop constraint if exists channel_inbox_channel_check;
alter table public.channel_inbox add constraint channel_inbox_channel_check check (channel in ('zomato','swiggy','boh'));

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
    if v_ch not in ('zomato','swiggy','boh') then raise exception 'Unknown delivery app'; end if;
    if length(v_cref) < 3 then raise exception 'Enter the % order number', public.channel_name(v_ch); end if;
    if exists (select 1 from public.orders where business_id = p_business and channel = v_ch and channel_ref = v_cref and status <> 'cancelled' and created_at > now() - interval '3 days') then
      raise exception '% order % is already in the POS', public.channel_name(v_ch), v_cref;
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
                                case when v_ch is not null then public.channel_name(v_ch) || ' #' || v_cref else initcap(v_kind) || ' #' || v_no end) end;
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

create or replace function public.pos_channel_bill(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ch text; v_cref text; v_bill jsonb; bl public.pos_bills; v_total numeric; v_rate numeric; v_comm numeric; v_gstp boolean; v_f numeric; v_tax numeric;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  select channel, channel_ref into v_ch, v_cref from public.orders
   where business_id = p_business and pos_ref = p->>'ref' and bill_id is null and status <> 'cancelled' and channel is not null order by created_at limit 1;
  if v_ch is null then raise exception 'This is not an open Zomato or Swiggy order'; end if;
  v_bill := public.pos_bill(p_business, jsonb_build_object('ref', p->>'ref', 'discount', coalesce((p->>'discount')::numeric, 0), 'discount_type', 'amount', 'unpaid', true,
                                                           'note', public.channel_name(v_ch) || ' order ' || coalesce(v_cref, '')));
  select * into bl from public.pos_bills where id = (v_bill->>'id')::uuid;
  select coalesce((ms.channels -> v_ch ->> 'commission')::numeric, 0), coalesce((ms.channels -> v_ch ->> 'gst_by_platform')::boolean, v_ch in ('zomato','swiggy'))
    into v_rate, v_gstp from public.menu_settings ms where business_id = p_business;
  v_gstp := coalesce(v_gstp, v_ch in ('zomato','swiggy'));
  -- platform pays GST (section 9(5)): no GST or service charge on our bill. Otherwise keep the restaurant's GST, no service charge.
  -- without the platform paying GST: drop the service charge and scale GST down with it (GST is proportional to the base)
  v_f := case when (bl.subtotal - bl.discount + bl.service) > 0 then (bl.subtotal - bl.discount) / (bl.subtotal - bl.discount + bl.service) else 1 end;
  v_tax := case when v_gstp then 0 else round(bl.tax * v_f, 2) end;
  v_total := case when v_gstp then round(bl.subtotal - bl.discount) else round((bl.total - bl.round_off) * v_f) end;
  v_comm := round(v_total * least(60, greatest(0, coalesce(v_rate, 0))) / 100 * 1.18, 2);
  update public.pos_bills set service = 0, tax = v_tax, tax_rate = case when v_gstp then 0 else tax_rate end,
         round_off = v_total - (bl.subtotal - bl.discount + v_tax * (case when coalesce((select gst_inclusive from public.menu_settings where business_id = p_business), false) then 0 else 1 end)), total = v_total, paid = v_total, due = 0, status = 'paid',
         payments = jsonb_build_array(jsonb_build_object('mode', v_ch, 'amount', v_total, 'at', now())),
         channel = v_ch, channel_ref = v_cref, commission = v_comm, payout = v_total - v_comm, updated_at = now()
   where id = bl.id returning * into bl;
  return to_jsonb(bl);
end $$;

create or replace function public.pos_channel_settle(p_business uuid, p_channel text, p_upto date) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if p_channel not in ('zomato','swiggy','boh') then raise exception 'Unknown delivery app'; end if;
  update public.pos_bills set settled_at = now(), updated_at = now()
   where business_id = p_business and channel = p_channel and status <> 'void' and settled_at is null and (created_at at time zone 'Asia/Kolkata')::date <= p_upto;
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.pos_kot(uuid, jsonb), public.pos_channel_bill(uuid, jsonb), public.pos_channel_settle(uuid, text, date) from public, anon;
grant execute on function public.pos_kot(uuid, jsonb), public.pos_channel_bill(uuid, jsonb), public.pos_channel_settle(uuid, text, date) to authenticated;
