-- Change how a bill was paid (cash ⇄ UPI ⇄ card, or a split) without changing the amount paid.
-- Staff can fix today's bills; only the owner can change an older day. A day already closed in the cash book must be reopened first.
create or replace function public.gc_bill_payments_edit(p_bill uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bl public.gc_bills; c numeric := round(coalesce((p->>'cash')::numeric, 0), 2); u numeric := round(coalesce((p->>'upi')::numeric, 0), 2);
        k numeric := round(coalesce((p->>'card')::numeric, 0), 2); t0 timestamptz; bd date; old text; pb text;
begin
  select * into bl from public.gc_bills where id = p_bill for update; if not found then raise exception 'Bill not found'; end if;
  perform public.gc_guard(bl.business_id);
  if bl.status = 'void' then raise exception 'This bill is cancelled'; end if;
  if bl.paid <= 0 then raise exception 'Nothing has been paid on this bill yet'; end if;
  if c < 0 or u < 0 or k < 0 then raise exception 'Amounts can''t be below zero'; end if;
  if c + u + k <> bl.paid then raise exception 'Cash + UPI + card must add up to the ₹% paid', bl.paid; end if;
  select min(created_at), string_agg(upper(mode) || ' ' || amount, ' + ' order by id), max(paid_by) into t0, old, pb from public.gc_payments where bill_id = bl.id;
  bd := public.gc_bday(bl.business_id, t0);
  if bd <> public.gc_bday(bl.business_id, now()) and not public.gc_can_setup(bl.business_id) then raise exception 'Only the owner can change an older day''s payment'; end if;
  if exists (select 1 from public.gc_cash_days where business_id = bl.business_id and day = bd) then raise exception 'The cash book for % is already closed. Reopen that day first.', to_char(bd, 'DD Mon'); end if;
  delete from public.gc_payments where bill_id = bl.id;
  insert into public.gc_payments (business_id, bill_id, customer_id, mode, amount, paid_by, created_by, created_at)
  select bl.business_id, bl.id, bl.customer_id, m, a, pb, auth.uid(), t0 from (values ('cash', c), ('upi', u), ('card', k)) v(m, a) where a > 0;
  update public.gc_bills set notes = trim(coalesce(notes, '') || ' [Payment changed ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am') || ': was ' || old || ']')
  where id = bl.id returning * into bl;
  return public.gc_bill_json(bl);
end $$;
revoke execute on function public.gc_bill_payments_edit(uuid, jsonb) from public, anon;
grant execute on function public.gc_bill_payments_edit(uuid, jsonb) to authenticated;
