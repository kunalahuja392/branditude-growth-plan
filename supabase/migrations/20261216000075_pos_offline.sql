-- Offline billing: the POS keeps working when the internet drops. KOTs and bills are saved on the device with a
-- client_id and sent here when the connection is back. The same client_id never creates a second KOT or bill
-- (platform retries and double taps are safe). Offline bills keep their printed offline number and the time they were made.

alter table public.orders add column if not exists client_id text;
alter table public.pos_bills add column if not exists client_id text;
alter table public.pos_bills add column if not exists offline_no text;
create unique index if not exists orders_client_id on public.orders (business_id, client_id) where client_id is not null;
create unique index if not exists pos_bills_client_id on public.pos_bills (business_id, client_id) where client_id is not null;

-- p = pos_kot payload + {client_id, offline_at}
create or replace function public.pos_kot_sync(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cid text := left(coalesce(p->>'client_id', ''), 64); o public.orders; r jsonb; v_at timestamptz := nullif(p->>'offline_at', '')::timestamptz;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if length(v_cid) < 8 then raise exception 'Missing client id'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || ':' || v_cid, 0));
  select * into o from public.orders where business_id = p_business and client_id = v_cid;
  if o.id is not null then
    return jsonb_build_object('order_id', o.id, 'order_no', o.order_no, 'ref', o.pos_ref, 'label', o.table_label, 'total', o.total, 'duplicate', true);
  end if;
  r := public.pos_kot(p_business, p - 'client_id' - 'offline_at');
  update public.orders set client_id = v_cid,
         created_at = case when v_at is not null and v_at between now() - interval '3 days' and now() then v_at else created_at end
   where id = (r->>'order_id')::uuid;
  return r;
end $$;

-- p = pos_bill payload + {client_id, offline_no, offline_at, pay_full?: 'cash'|'upi'|'card'}
create or replace function public.pos_bill_sync(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cid text := left(coalesce(p->>'client_id', ''), 64); bl public.pos_bills; r jsonb; v_at timestamptz := nullif(p->>'offline_at', '')::timestamptz;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  if length(v_cid) < 8 then raise exception 'Missing client id'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_business::text || ':' || v_cid, 0));
  select * into bl from public.pos_bills where business_id = p_business and client_id = v_cid;
  if bl.id is not null then return to_jsonb(bl) || jsonb_build_object('duplicate', true); end if;
  if coalesce(p->>'pay_full', '') in ('cash','upi','card') then
    -- paid in full with one mode: bill it, then pay exactly what the server says is due (no rounding mismatch)
    r := public.pos_bill(p_business, (p - 'client_id' - 'offline_no' - 'offline_at' - 'pay_full' - 'payments') || '{"unpaid": true}');
    if coalesce((r->>'due')::numeric, 0) > 0 then r := public.pos_bill_pay((r->>'id')::uuid, p->>'pay_full', (r->>'due')::numeric); end if;
  else
    r := public.pos_bill(p_business, p - 'client_id' - 'offline_no' - 'offline_at' - 'pay_full');
  end if;
  if v_at is null or v_at not between now() - interval '3 days' and now() then v_at := null; end if;
  update public.pos_bills set client_id = v_cid, offline_no = nullif(left(coalesce(p->>'offline_no', ''), 40), ''),
         created_at = coalesce(v_at, created_at),
         payments = case when v_at is null then payments else (select coalesce(jsonb_agg(x || jsonb_build_object('at', v_at)), '[]') from jsonb_array_elements(payments) x) end
   where id = (r->>'id')::uuid returning * into bl;
  return r || jsonb_build_object('offline_no', bl.offline_no, 'created_at', bl.created_at);
end $$;

revoke execute on function public.pos_kot_sync(uuid, jsonb), public.pos_bill_sync(uuid, jsonb) from public, anon;
grant execute on function public.pos_kot_sync(uuid, jsonb), public.pos_bill_sync(uuid, jsonb) to authenticated;
