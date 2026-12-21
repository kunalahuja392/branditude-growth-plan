-- Paid bill → back to unpaid (money wasn't actually received / entered by mistake). Same rules as changing cash/UPI:
-- staff only for today's business day, owner any day; a closed cash day must be reopened first. A note keeps what was removed.
create or replace function public.gc_bill_mark_unpaid(p_bill uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bl public.gc_bills; t0 timestamptz; bd date; old text;
begin
  select * into bl from public.gc_bills where id = p_bill for update; if not found then raise exception 'Bill not found'; end if;
  perform public.gc_guard(bl.business_id);
  if bl.status = 'void' then raise exception 'This bill is cancelled'; end if;
  if bl.paid <= 0 then raise exception 'This bill is already unpaid'; end if;
  select min(created_at), string_agg(upper(mode) || ' ' || amount, ' + ' order by id) into t0, old from public.gc_payments where bill_id = bl.id;
  bd := public.gc_bday(bl.business_id, coalesce(t0, bl.created_at));
  if bd <> public.gc_bday(bl.business_id, now()) and not public.gc_can_setup(bl.business_id) then raise exception 'Only the owner can change an older day''s bill'; end if;
  if exists (select 1 from public.gc_cash_days where business_id = bl.business_id and day = bd) then raise exception 'The cash book for % is already closed. Reopen that day first.', to_char(bd, 'DD Mon'); end if;
  delete from public.gc_payments where bill_id = bl.id;
  update public.gc_bills set paid = 0,
         notes = trim(coalesce(notes, '') || ' [Marked unpaid ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am') || ': was ' || coalesce(old, '₹' || bl.paid) || ']')
   where id = bl.id;
  bl := public.gc_bill_recalc(bl.id);
  return public.gc_bill_json(bl);
end $$;
revoke execute on function public.gc_bill_mark_unpaid(uuid) from public, anon;
grant execute on function public.gc_bill_mark_unpaid(uuid) to authenticated;
notify pgrst, 'reload schema';
