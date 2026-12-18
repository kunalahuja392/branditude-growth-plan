-- POS bills go into Accounts (sales + money in by cash / UPI / card) the moment a bill is saved, paid or voided.
-- Before: only when the Accounts page was opened, or the nightly sync, and only if "POS" was ticked in Accounts settings.
-- Now:
--   * A restaurant's first POS bill switches on Accounts sync for POS (if Accounts settings were never saved).
--     Owners can still untick it in Accounts → Settings; we never re-tick it.
--   * Every bill change re-posts that day's POS entries (acc_sync_internal is idempotent per day and mode).

create or replace function public.pos_bills_to_accounts() returns trigger
language plpgsql security definer set search_path = public as $$
declare b uuid := coalesce(new.business_id, old.business_id); s public.acc_settings; d1 date; d2 date;
begin
  select * into s from public.acc_settings where business_id = b;
  if not found then
    insert into public.acc_settings (business_id, auto, sources, sync_from)
    values (b, true, array['pos'], (now() at time zone 'Asia/Kolkata')::date) on conflict (business_id) do nothing;
    select * into s from public.acc_settings where business_id = b;
  end if;
  if not s.auto or not ('pos' = any(s.sources)) then return null; end if;
  d1 := (coalesce(new.created_at, old.created_at) at time zone 'Asia/Kolkata')::date;
  d2 := greatest(d1, (now() at time zone 'Asia/Kolkata')::date);          -- a late payment lands on the day it was received
  begin
    perform public.acc_sync_internal(b, greatest(d1, coalesce(s.sync_from, d1)), d2);
  exception when others then raise warning 'pos_bills_to_accounts %: %', b, sqlerrm;   -- never block a bill because of Accounts
  end;
  return null;
end $$;
revoke execute on function public.pos_bills_to_accounts() from public, anon, authenticated;

drop trigger if exists pos_bills_to_accounts on public.pos_bills;
create trigger pos_bills_to_accounts after insert or update of status, total, paid, payments, tax on public.pos_bills
  for each row execute function public.pos_bills_to_accounts();

-- ALL AROUND the 99 shop: POS → Accounts on from today
insert into public.acc_settings (business_id, auto, sources, sync_from)
select id, true, array['pos'], (now() at time zone 'Asia/Kolkata')::date from public.businesses where id = '19dfc334-2af8-4475-9a73-01be13fd14b3'
on conflict (business_id) do update set auto = true,
  sources = (select array_agg(distinct x) from unnest(public.acc_settings.sources || array['pos']) x),
  sync_from = coalesce(public.acc_settings.sync_from, excluded.sync_from);
