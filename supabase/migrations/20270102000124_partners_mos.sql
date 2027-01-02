-- =====================================================================================================
-- Payment partners (Kunal, 2 Jan 2027; first partner: MOS = MY OWN SERVICES, Nehal ji).
-- A client that belongs to a partner ALWAYS pays into the partner's own Razorpay, for every purchase and renewal,
-- wherever they buy (our own portal included). Everyone else keeps paying into Branditude's Razorpay, unchanged.
--  * partners: name, contact, UPI, share %, settlement weekday, Razorpay key id; the key secret and webhook secret
--    live in Supabase Vault (only the Razorpay function can read them). pay_enabled stays off until Kunal switches it on.
--  * businesses.partner_id: set by Kunal (admin_set_partner) or, for a NEW account coming from the partner's link,
--    by partner_claim(). Once set it never changes except by Kunal; every change is logged in partner_changes.
--  * payments.partner_id / pay_account: stamped by the server when the Razorpay order is made (from the client's
--    record, never from the page). refund_amount for the ledger.
--  * partner_ledger (view, Branditude staff) and partner_dues(): each sale, MOS share, Branditude share, and what the
--    partner owes up to the last settlement weekday, minus settlements already recorded (partner_settlements).
--  * partner_preview(): what would change before Kunal marks an existing client as a partner's (pending orders etc.).
-- No autopay mandates exist in this app, so nothing running has to be moved.
-- To undo: drop the new functions, view, tables and columns (businesses.partner_id, payments.partner_id/pay_account/
-- refund_amount/refunded_at) and the two triggers.
-- =====================================================================================================
create table if not exists public.partners (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9]{2,20}$'),
  name text not null check (length(trim(name)) between 2 and 80),
  phone text not null default '' check (phone = '' or phone ~ '^\d{10,15}$'),
  email text not null default '',
  upi_id text not null default '',
  share_pct numeric(5,2) not null default 35 check (share_pct between 0 and 100),
  settle_weekday int not null default 3 check (settle_weekday between 0 and 6), -- 0 Sunday … 3 Wednesday
  pay_enabled boolean not null default false,
  rzp_key_id text not null default '' check (rzp_key_id = '' or rzp_key_id ~ '^rzp_(test|live)_[A-Za-z0-9]+$'),
  rzp_secret_vault uuid,
  rzp_webhook_vault uuid,
  active boolean not null default true,
  note text not null default '',
  created_at timestamptz not null default now()
);
alter table public.partners enable row level security;
drop policy if exists partners_staff on public.partners;
create policy partners_staff on public.partners for select using (public.is_staff());
-- writes only through the admin functions below (super admin)
revoke insert, update, delete on public.partners from anon, authenticated;

alter table public.businesses add column if not exists partner_id uuid references public.partners(id);
create index if not exists businesses_partner on public.businesses (partner_id) where partner_id is not null;

create table if not exists public.partner_changes (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  old_partner uuid, new_partner uuid,
  changed_by uuid, how text not null, note text not null default '',
  at timestamptz not null default now()
);
alter table public.partner_changes enable row level security;
drop policy if exists partner_changes_staff on public.partner_changes;
create policy partner_changes_staff on public.partner_changes for select using (public.is_staff());
revoke insert, update, delete on public.partner_changes from anon, authenticated;

-- Only the two functions below may change a client's partner (they set app.partner_change); every change is logged.
create or replace function public.partner_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.partner_id is distinct from old.partner_id then
    if coalesce(current_setting('app.partner_change', true), '') = '' then
      raise exception 'Only Kunal can change which partner a client belongs to';
    end if;
    insert into public.partner_changes (business_id, old_partner, new_partner, changed_by, how, note)
    values (new.id, old.partner_id, new.partner_id, auth.uid(), current_setting('app.partner_change', true), coalesce(current_setting('app.partner_note', true), ''));
  end if;
  return new;
end $$;
drop trigger if exists businesses_partner_guard on public.businesses;
create trigger businesses_partner_guard before update of partner_id on public.businesses for each row execute function public.partner_guard();

create or replace function public.partner_guard_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.partner_id is not null and coalesce(current_setting('app.partner_change', true), '') = '' then new.partner_id := null; end if;
  return new;
end $$;
drop trigger if exists businesses_partner_guard_ins on public.businesses;
create trigger businesses_partner_guard_ins before insert on public.businesses for each row execute function public.partner_guard_insert();

alter table public.payments add column if not exists partner_id uuid references public.partners(id);
alter table public.payments add column if not exists pay_account text;          -- 'branditude' | 'partner' | 'partner_upi'
alter table public.payments add column if not exists refund_amount numeric(12,2) not null default 0;
alter table public.payments add column if not exists refunded_at timestamptz;

create table if not exists public.partner_settlements (
  id bigint generated always as identity primary key,
  partner_id uuid not null references public.partners(id),
  amount numeric(12,2) not null check (amount > 0),
  upto date not null,
  paid_on date not null default current_date,
  note text not null default '',
  created_by uuid, created_at timestamptz not null default now()
);
alter table public.partner_settlements enable row level security;
drop policy if exists partner_settlements_staff on public.partner_settlements;
create policy partner_settlements_staff on public.partner_settlements for select using (public.is_staff());
revoke insert, update, delete on public.partner_settlements from anon, authenticated;

-- ---------- Admin (super admin = Kunal) ----------
create or replace function public.admin_partner_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid := nullif(p->>'id','')::uuid; v_ph text := regexp_replace(coalesce(p->>'phone',''), '\D', '', 'g');
begin
  if not public.is_super_admin() then raise exception 'Only Kunal can change partners'; end if;
  if length(v_ph) = 10 then v_ph := '91' || v_ph; end if;
  p := p || jsonb_build_object('phone', v_ph);
  if v is null then
    insert into public.partners (code, name, phone, email, upi_id, share_pct, settle_weekday, note)
    values (lower(trim(p->>'code')), trim(p->>'name'), coalesce(p->>'phone',''), coalesce(p->>'email',''), coalesce(p->>'upi_id',''),
            coalesce((p->>'share_pct')::numeric, 35), coalesce((p->>'settle_weekday')::int, 3), coalesce(p->>'note',''))
    returning id into v;
  else
    update public.partners set name = coalesce(trim(p->>'name'), name), phone = coalesce(p->>'phone', phone), email = coalesce(p->>'email', email),
      upi_id = coalesce(p->>'upi_id', upi_id), share_pct = coalesce((p->>'share_pct')::numeric, share_pct),
      settle_weekday = coalesce((p->>'settle_weekday')::int, settle_weekday), note = coalesce(p->>'note', note),
      active = coalesce((p->>'active')::boolean, active), pay_enabled = coalesce((p->>'pay_enabled')::boolean, pay_enabled)
    where id = v;
  end if;
  return v;
end $$;

-- Keys are typed by Kunal or Nehal ji in the admin and go straight into Vault. They are never returned to any browser.
create or replace function public.admin_partner_set_keys(p_partner uuid, p_key_id text, p_secret text, p_webhook_secret text) returns jsonb
language plpgsql security definer set search_path = public, vault as $$
declare pr public.partners;
begin
  if not public.is_super_admin() then raise exception 'Only Kunal can set payment keys'; end if;
  select * into pr from public.partners where id = p_partner; if pr.id is null then raise exception 'Partner not found'; end if;
  if p_key_id is not null and p_key_id <> '' and p_key_id !~ '^rzp_(test|live)_[A-Za-z0-9]+$' then raise exception 'The key id starts with rzp_test_ or rzp_live_'; end if;
  if p_key_id is not null then update public.partners set rzp_key_id = p_key_id where id = p_partner; end if;
  if coalesce(p_secret, '') <> '' then
    if pr.rzp_secret_vault is null then
      update public.partners set rzp_secret_vault = vault.create_secret(p_secret, 'partner_rzp_secret_' || pr.code) where id = p_partner;
    else perform vault.update_secret(pr.rzp_secret_vault, p_secret); end if;
  end if;
  if coalesce(p_webhook_secret, '') <> '' then
    if pr.rzp_webhook_vault is null then
      update public.partners set rzp_webhook_vault = vault.create_secret(p_webhook_secret, 'partner_rzp_webhook_' || pr.code) where id = p_partner;
    else perform vault.update_secret(pr.rzp_webhook_vault, p_webhook_secret); end if;
  end if;
  select * into pr from public.partners where id = p_partner;
  return jsonb_build_object('key_id', pr.rzp_key_id, 'secret_saved', pr.rzp_secret_vault is not null, 'webhook_saved', pr.rzp_webhook_vault is not null);
end $$;

-- What changes if this client is marked as the partner's (shown to Kunal before he confirms)
create or replace function public.partner_preview(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Not allowed'; end if;
  return (select jsonb_build_object(
    'name', b.name, 'status', b.status, 'paid_until', b.subscription_ends,
    'partner_now', (select name from public.partners where id = b.partner_id),
    'pending_payments', (select count(*) from public.payments p where p.business_id = b.id and p.status = 'pending'),
    'pending_with_our_order', (select count(*) from public.payments p where p.business_id = b.id and p.status = 'pending' and p.meta ? 'rzp_order'),
    'confirmed_payments', (select count(*) from public.payments p where p.business_id = b.id and p.status = 'confirmed'),
    'autopay', false)
    from public.businesses b where b.id = p_business);
end $$;

create or replace function public.admin_set_partner(p_business uuid, p_partner uuid, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Only Kunal can change which partner a client belongs to'; end if;
  perform set_config('app.partner_change', 'admin', true);
  perform set_config('app.partner_note', coalesce(p_note, ''), true);
  update public.businesses set partner_id = p_partner where id = p_business;
  -- pending payments not yet paid are re-priced on the right account at the next checkout
  update public.payments set meta = meta - 'rzp_order' - 'rzp_paise' - 'rzp_account', partner_id = p_partner
   where business_id = p_business and status = 'pending';
  return public.partner_preview(p_business);
end $$;

-- A NEW account that came from the partner's link (e.g. ?partner=mos): the owner's own business, no partner yet,
-- created in the last 2 days and never paid. Older or paid accounts need Kunal.
create or replace function public.partner_claim(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pr public.partners; b public.businesses;
begin
  select * into pr from public.partners where code = lower(trim(p_code)) and active; if pr.id is null then return jsonb_build_object('ok', false); end if;
  select * into b from public.businesses where owner_id = auth.uid() order by created_at desc limit 1;
  if b.id is null or b.partner_id is not null or b.created_at < now() - interval '2 days'
     or exists (select 1 from public.payments where business_id = b.id and status = 'confirmed') then return jsonb_build_object('ok', false); end if;
  perform set_config('app.partner_change', 'link', true);
  perform set_config('app.partner_note', 'new account from ' || pr.code || ' link', true);
  update public.businesses set partner_id = pr.id where id = b.id;
  update public.payments set meta = meta - 'rzp_order' - 'rzp_paise' - 'rzp_account', partner_id = pr.id where business_id = b.id and status = 'pending';
  return jsonb_build_object('ok', true, 'partner', pr.name);
end $$;

-- ---------- For the shop (their own partner's public details only) ----------
create or replace function public.my_partner(p_business uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_member(p_business) then
    (select jsonb_build_object('name', pr.name, 'phone', pr.phone, 'upi_id', pr.upi_id, 'online', pr.pay_enabled and pr.rzp_key_id <> '' and pr.rzp_secret_vault is not null)
       from public.businesses b join public.partners pr on pr.id = b.partner_id where b.id = p_business) end
$$;

-- ---------- For the Razorpay function only (service role) ----------
create or replace function public.partner_rzp_keys(p_partner uuid) returns jsonb
language plpgsql stable security definer set search_path = public, vault as $$
declare pr public.partners;
begin
  select * into pr from public.partners where id = p_partner; if pr.id is null then return null; end if;
  return jsonb_build_object('id', pr.id, 'name', pr.name, 'phone', pr.phone, 'upi_id', pr.upi_id, 'enabled', pr.pay_enabled and pr.active, 'key_id', pr.rzp_key_id,
    'secret', (select decrypted_secret from vault.decrypted_secrets where id = pr.rzp_secret_vault),
    'webhook_secret', (select decrypted_secret from vault.decrypted_secrets where id = pr.rzp_webhook_vault));
end $$;

-- Confirms a Razorpay payment only when it came through the account that made the order
create or replace function public.razorpay_paid_acct(p_payment uuid, p_order text, p_rzp_payment text, p_paise bigint, p_account text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pay public.payments;
begin
  select * into pay from public.payments where id = p_payment;
  if pay.id is null then raise exception 'Payment not found'; end if;
  if coalesce(pay.meta->>'rzp_account', 'branditude') <> coalesce(p_account, 'branditude') then raise exception 'Account does not match'; end if;
  return public.razorpay_paid(p_payment, p_order, p_rzp_payment, p_paise);
end $$;

create or replace function public.partner_refund(p_payment uuid, p_amount numeric, p_account text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.payments set refund_amount = least(total, greatest(0, p_amount)), refunded_at = now()
   where id = p_payment and coalesce(meta->>'rzp_account', 'branditude') = coalesce(p_account, 'branditude');
end $$;

revoke execute on function public.partner_rzp_keys(uuid) from public, anon, authenticated;
revoke execute on function public.razorpay_paid_acct(uuid, text, text, bigint, text) from public, anon, authenticated;
revoke execute on function public.partner_refund(uuid, numeric, text) from public, anon, authenticated;
revoke execute on function public.partner_guard() from public, anon, authenticated;
revoke execute on function public.partner_guard_insert() from public, anon, authenticated;
grant execute on function public.admin_partner_save(jsonb) to authenticated;
grant execute on function public.admin_partner_set_keys(uuid, text, text, text) to authenticated;
grant execute on function public.partner_preview(uuid) to authenticated;
grant execute on function public.admin_set_partner(uuid, uuid, text) to authenticated;
grant execute on function public.partner_claim(text) to authenticated;
grant execute on function public.my_partner(uuid) to authenticated;

-- ---------- Ledger ----------
-- Every confirmed payment of a partner's client. Shares on the amount before GST, minus refunds.
create or replace view public.partner_ledger with (security_invoker = true) as
select p.id as payment_id, p.partner_id, pr.name as partner, b.name as client, p.kind, p.description as product,
       p.amount, p.gst, p.total, p.confirmed_at::date as paid_on, coalesce(p.meta->>'rzp_payment', p.utr) as gateway_payment,
       p.pay_account, p.refund_amount,
       round((p.amount - least(p.refund_amount, p.amount)) * pr.share_pct / 100, 2) as partner_share,
       round((p.amount - least(p.refund_amount, p.amount)) - (p.amount - least(p.refund_amount, p.amount)) * pr.share_pct / 100, 2) as branditude_share,
       (p.confirmed_at::date + ((pr.settle_weekday - extract(dow from p.confirmed_at)::int + 7) % 7)) as settle_on
  from public.payments p join public.partners pr on pr.id = p.partner_id join public.businesses b on b.id = p.business_id
 where p.status = 'confirmed' and public.is_staff();

-- What the partner owes Branditude for sales it collected (its own Razorpay or UPI), up to the last settlement day,
-- minus settlements recorded. Sales that came into Branditude's account the other way round show as Branditude owing.
create or replace function public.partner_dues(p_partner uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pr public.partners; v_upto date; v_owed numeric; v_paid numeric; v_rev numeric;
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  select * into pr from public.partners where id = p_partner;
  v_upto := current_date - ((extract(dow from current_date)::int - pr.settle_weekday + 7) % 7);
  select coalesce(sum(branditude_share) filter (where pay_account in ('partner','partner_upi')), 0),
         coalesce(sum(partner_share) filter (where coalesce(pay_account,'branditude') = 'branditude'), 0)
    into v_owed, v_rev from public.partner_ledger where partner_id = p_partner and paid_on <= v_upto;
  select coalesce(sum(amount), 0) into v_paid from public.partner_settlements where partner_id = p_partner;
  return jsonb_build_object('upto', v_upto, 'partner_owes', v_owed, 'branditude_owes', v_rev, 'settled', v_paid, 'balance', v_owed - v_rev - v_paid);
end $$;
grant execute on function public.partner_dues(uuid) to authenticated;

create or replace function public.admin_partner_settle(p_partner uuid, p_amount numeric, p_upto date, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Not allowed'; end if;
  insert into public.partner_settlements (partner_id, amount, upto, note, created_by) values (p_partner, p_amount, p_upto, coalesce(p_note, ''), auth.uid());
end $$;
grant execute on function public.admin_partner_settle(uuid, numeric, date, text) to authenticated;

-- When a payment is confirmed (online or by the team), record whose client it was and which account took the money.
create or replace function public.payment_partner_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_partner uuid;
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    select partner_id into v_partner from public.businesses where id = new.business_id;
    new.partner_id := coalesce(new.partner_id, v_partner);
    if new.pay_account is null then
      new.pay_account := case
        when coalesce(new.meta->>'rzp_account', 'branditude') <> 'branditude' then 'partner'
        when new.partner_id is not null and coalesce(new.meta->>'method', '') <> 'razorpay' then 'partner_upi'
        else 'branditude' end;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.payment_partner_stamp() from public, anon, authenticated;
drop trigger if exists payments_partner_stamp on public.payments;
create trigger payments_partner_stamp before update of status on public.payments for each row execute function public.payment_partner_stamp();
