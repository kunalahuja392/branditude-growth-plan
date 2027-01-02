-- =====================================================================================================
-- Gaming: part payments on unpaid bills (Mohit Bhaiya, 2 Jan 2027). Only for clubs Branditude switches on
-- (businesses.early_access 'part_pay'); every other club works exactly as before (these functions are only called
-- by the new screens, which appear only with the switch).
--  * gc_bill_part_pay: amount (refused if above what's left), cash/UPI/card, who paid (optional) and the time
--    (now, or earlier today / the last 7 days, never before the bill or in the future, never in a closed cash day).
--    It counts in that day's sales and payment totals on the day it was paid (reports add up gc_payments by time),
--    and the bill closes by itself when nothing is left.
--  * gc_payment_undo: the owner/admin undoes a wrong part payment with a reason. The payment moves to
--    gc_payment_undos (kept for good, shown on the bill), the bill's paid/left are worked out again.
-- To undo: drop both functions and the table.
-- =====================================================================================================
create table if not exists public.gc_payment_undos (
  id bigserial primary key,
  payment_id bigint not null,
  business_id uuid not null references public.businesses(id) on delete cascade,
  bill_id uuid not null references public.gc_bills(id) on delete cascade,
  mode text not null, amount numeric(12,2) not null, paid_by text, paid_at timestamptz not null, taken_by uuid,
  reason text not null, undone_by uuid, undone_at timestamptz not null default now()
);
create index if not exists gc_payment_undos_bill on public.gc_payment_undos (bill_id);
alter table public.gc_payment_undos enable row level security;
drop policy if exists gc_payment_undos_read on public.gc_payment_undos;
create policy gc_payment_undos_read on public.gc_payment_undos for select using (public.is_member(business_id) or public.is_staff());
revoke insert, update, delete on public.gc_payment_undos from anon, authenticated;

create or replace function public.gc_bill_part_pay(p_bill uuid, p_mode text, p_amount numeric, p_paid_by text default null, p_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bl public.gc_bills; a numeric := round(coalesce(p_amount, 0), 2); t timestamptz := coalesce(p_at, now()); bd date;
begin
  select * into bl from public.gc_bills where id = p_bill for update; if not found then raise exception 'Bill not found'; end if;
  perform public.gc_guard(bl.business_id);
  if bl.status = 'void' then raise exception 'This bill is cancelled'; end if;
  if p_mode not in ('cash', 'upi', 'card') then raise exception 'Choose cash, UPI or card'; end if;
  if a <= 0 then raise exception 'Enter the amount paid'; end if;
  if bl.due <= 0 then raise exception 'Nothing is left to pay on this bill'; end if;
  if a > bl.due then raise exception 'That''s more than what''s left (₹%)', to_char(bl.due, 'FM999999990.00'); end if;
  if t > now() + interval '2 minutes' then raise exception 'The time can''t be in the future'; end if;
  if t < bl.created_at - interval '1 minute' then raise exception 'The time can''t be before the bill was made'; end if;
  if t < now() - interval '7 days' then raise exception 'The time can be at most 7 days ago'; end if;
  bd := public.gc_bday(bl.business_id, t);
  if exists (select 1 from public.gc_cash_days where business_id = bl.business_id and day = bd) then
    raise exception 'The cash book for % is already closed. Reopen that day first.', to_char(bd, 'DD Mon'); end if;
  insert into public.gc_payments (business_id, bill_id, customer_id, mode, amount, paid_by, created_by, created_at)
  values (bl.business_id, bl.id, bl.customer_id, p_mode, a, nullif(trim(coalesce(p_paid_by, '')), ''), auth.uid(), t);
  update public.gc_bills set paid = paid + a, due = due - a, status = case when due - a <= 0 then 'paid' else 'partial' end where id = bl.id returning * into bl;
  return public.gc_bill_json(bl);
end $$;

create or replace function public.gc_payment_undo(p_payment bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pm public.gc_payments; bl public.gc_bills; bd date;
begin
  select * into pm from public.gc_payments where id = p_payment; if not found then raise exception 'Payment not found'; end if;
  select * into bl from public.gc_bills where id = pm.bill_id for update;
  perform public.gc_guard(bl.business_id);
  if not (public.is_staff() or public.has_perm(bl.business_id, 'settings')) then raise exception 'Only the owner or an admin can undo a payment'; end if;
  if bl.status = 'void' then raise exception 'This bill is cancelled'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  bd := public.gc_bday(bl.business_id, pm.created_at);
  if exists (select 1 from public.gc_cash_days where business_id = bl.business_id and day = bd) then
    raise exception 'The cash book for % is already closed. Reopen that day first.', to_char(bd, 'DD Mon'); end if;
  insert into public.gc_payment_undos (payment_id, business_id, bill_id, mode, amount, paid_by, paid_at, taken_by, reason, undone_by)
  values (pm.id, pm.business_id, pm.bill_id, pm.mode, pm.amount, pm.paid_by, pm.created_at, pm.created_by, trim(p_reason), auth.uid());
  delete from public.gc_payments where id = pm.id;
  update public.gc_bills set paid = greatest(0, paid - pm.amount) where id = bl.id;
  bl := public.gc_bill_recalc(bl.id);
  return public.gc_bill_json(bl);
end $$;
revoke execute on function public.gc_bill_part_pay(uuid, text, numeric, text, timestamptz) from public, anon;
revoke execute on function public.gc_payment_undo(bigint, text) from public, anon;
grant execute on function public.gc_bill_part_pay(uuid, text, numeric, text, timestamptz) to authenticated;
grant execute on function public.gc_payment_undo(bigint, text) to authenticated;
