-- Change how a saved bill was paid (e.g. Cash → UPI, or split it) without touching the amount.
-- Needs the admin PIN (owner/admin can do it without one until a PIN is set). Every change is logged; Accounts re-post by themselves.
create table if not exists public.pos_pay_changes (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  bill_id uuid not null references public.pos_bills(id) on delete cascade,
  bill_no int,
  old_payments jsonb not null,
  new_payments jsonb not null,
  reason text not null default '',
  by_user uuid,
  by_email text,
  at timestamptz not null default now()
);
create index if not exists pos_pay_changes_biz on public.pos_pay_changes (business_id, at desc);
alter table public.pos_pay_changes enable row level security;
drop policy if exists pos_pay_changes_read on public.pos_pay_changes;
create policy pos_pay_changes_read on public.pos_pay_changes for select using (public.is_staff() or public.is_member(business_id));

-- p_pay: {"cash": 100, "upi": 268, "card": 0}; must add up to what was paid
create or replace function public.pos_bill_paymode(p_bill uuid, p_pay jsonb, p_pin text, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare b public.pos_bills; r public.pos_pins; np jsonb := '[]'; m text; a numeric; tot numeric := 0; t0 timestamptz;
begin
  select * into b from public.pos_bills where id = p_bill for update;
  if b.id is null or not public.can_use(b.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if b.status = 'void' then raise exception 'This bill was cancelled'; end if;
  if b.nc then raise exception 'Complimentary bills have no payment'; end if;
  if +b.paid <= 0 then raise exception 'Nothing paid on this bill yet. Use Collect.'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say why the payment mode is changing'; end if;
  -- PIN check (same rules as KOT reprint)
  select * into r from public.pos_pins where business_id = b.business_id for update;
  if r.business_id is null then
    if not public.pos_is_admin(b.business_id) then raise exception 'No admin PIN yet. Ask the owner to set one in ⚙ Bill settings.'; end if;
  else
    if r.locked_until > now() then raise exception 'Too many wrong PINs. Try again in a few minutes.'; end if;
    if coalesce(p_pin, '') = '' or crypt(p_pin, r.pin_hash) <> r.pin_hash then
      update public.pos_pins set fails = fails + 1, locked_until = case when fails + 1 >= 5 then now() + interval '5 minutes' end where business_id = b.business_id;
      return jsonb_build_object('error', 'Wrong PIN');   -- return, not raise, so the wrong try is counted
    end if;
    update public.pos_pins set fails = 0, locked_until = null where business_id = b.business_id;
  end if;
  select min((e->>'at')::timestamptz) into t0 from jsonb_array_elements(b.payments) e;
  foreach m in array array['cash', 'upi', 'card'] loop
    a := round(coalesce((p_pay->>m)::numeric, 0), 2);
    if a < 0 then raise exception 'Amounts cannot be negative'; end if;
    if a > 0 then np := np || jsonb_build_object('mode', m, 'amount', a, 'at', coalesce(t0, b.created_at)); tot := tot + a; end if;
  end loop;
  if tot <> +b.paid then raise exception 'Cash + UPI + card must add up to ₹% (what was paid)', b.paid; end if;
  if np = b.payments then raise exception 'Nothing changed'; end if;
  insert into public.pos_pay_changes (business_id, bill_id, bill_no, old_payments, new_payments, reason, by_user, by_email)
  values (b.business_id, b.id, b.bill_no, b.payments, np, left(trim(p_reason), 200), auth.uid(), (select email from auth.users where id = auth.uid()));
  update public.pos_bills set payments = np, updated_at = now() where id = b.id;
  return (select to_jsonb(x) from public.pos_bills x where x.id = b.id);
end $$;
revoke execute on function public.pos_bill_paymode(uuid, jsonb, text, text) from public, anon;
grant execute on function public.pos_bill_paymode(uuid, jsonb, text, text) to authenticated;
