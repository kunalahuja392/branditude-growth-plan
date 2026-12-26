-- Resellers (26 Dec 2026, Kunal's decision): shops sold by an authorised reseller see no Branditude price anywhere.
-- Wherever a price, plan or upgrade would show, the app shows "Connect to your reseller" with the reseller's name and number.
-- Prices are kept out of the browser for those logins: the price tables refuse them, and plan/module details come
-- from functions that leave the price columns out. Shops that came to Branditude directly are not affected.
-- No rate, commission or payment step for resellers is added.

create table if not exists public.resellers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 80),
  phone text not null check (phone ~ '^\d{10,15}$'),
  active boolean not null default true,
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid
);
alter table public.resellers enable row level security;
drop policy if exists resellers_staff on public.resellers;
create policy resellers_staff on public.resellers for all using (public.is_staff()) with check (public.is_staff());

alter table public.businesses add column if not exists reseller_id uuid references public.resellers(id) on delete set null;
create index if not exists businesses_reseller on public.businesses (reseller_id) where reseller_id is not null;

-- True for a signed-in shop login (owner or staff) of any shop that belongs to a reseller. Branditude team logins are never treated as one.
create or replace function public.is_reseller_user() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and not public.is_staff() and exists (
    select 1 from public.business_members m join public.businesses b on b.id = m.business_id
     where m.user_id = auth.uid() and b.reseller_id is not null)
$$;
grant execute on function public.is_reseller_user() to authenticated;

-- Price tables: refused for reseller-shop logins (the public website keeps working for visitors who aren't signed in).
drop policy if exists no_price_reseller on public.packages;
create policy no_price_reseller on public.packages as restrictive for select to authenticated using (not public.is_reseller_user());
drop policy if exists no_price_reseller on public.wa_credit_packs;
create policy no_price_reseller on public.wa_credit_packs as restrictive for select to authenticated using (not public.is_reseller_user());
drop policy if exists no_price_reseller on public.products;
create policy no_price_reseller on public.products as restrictive for select to authenticated using (not public.is_reseller_user());
drop policy if exists no_price_reseller on public.modules;
create policy no_price_reseller on public.modules as restrictive for select to authenticated using (not public.is_reseller_user());

-- What a reseller shop's app needs instead, without any price.
create or replace function public.my_plan(p_business uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_member(p_business) or public.is_staff() then
    (select to_jsonb(p) - 'monthly_price' - 'yearly_price' - 'discount_percent' - 'discount_label' - 'setup_fee' - 'setup_label'
       from public.packages p join public.businesses b on b.package_id = p.id where b.id = p_business) end
$$;
grant execute on function public.my_plan(uuid) to authenticated;

create or replace function public.my_modules() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(m) - 'addon_price' order by m.sort), '[]'::jsonb) from public.modules m where m.active and auth.uid() is not null
$$;
grant execute on function public.my_modules() to authenticated;

create or replace function public.reseller_contact(p_business uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.is_member(p_business) or public.is_staff() then
    (select jsonb_build_object('name', r.name, 'phone', r.phone) from public.businesses b join public.resellers r on r.id = b.reseller_id where b.id = p_business) end
$$;
grant execute on function public.reseller_contact(uuid) to authenticated;

-- WhatsApp rates: none for reseller-shop logins.
create or replace function public.wa_custom_rates()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s jsonb := (select value from public.settings where key = 'meta_rates'); lo numeric; hi numeric; cm numeric; k text; c numeric; out jsonb := '{}';
begin
  if public.is_reseller_user() then return null; end if;
  lo := coalesce((s->>'min_margin')::numeric, 20); hi := coalesce((s->>'max_margin')::numeric, 40);
  cm := least(greatest(coalesce((s->>'custom_margin')::numeric, hi), lo), hi);
  foreach k in array array['marketing', 'utility'] loop
    c := public.meta_cost(k);
    out := out || jsonb_build_object(k, trunc(c * (1 + cm / 100), 4));
  end loop;
  return out;
end $$;

-- Renewal / trial-ending WhatsApp reminders (with a link to the plan page) never go to reseller shops: the reseller handles renewals.
create or replace function public.plan_reminders_due()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('business_id', x.id, 'name', x.name, 'phone', x.phone, 'ends', x.subscription_ends,
           'days_left', x.subscription_ends - current_date, 'trial', x.status = 'trial',
           'owner', coalesce((select split_part(coalesce(nullif(p.full_name, ''), 'there'), ' ', 1) from public.business_members m join public.profiles p on p.id = m.user_id
                              where m.business_id = x.id and m.role = 'owner' limit 1), 'there'))), '[]'::jsonb)
  from public.businesses x
  where x.subscription_ends is not null and x.phone ~ '^\d{11,15}$' and x.reseller_id is null
    and ((x.status = 'active' and x.subscription_ends - current_date in (7, 3, 1, 0, -public.grace_days()))
      or (x.status = 'trial' and x.subscription_ends - current_date in (1, 0)))
    and not exists (select 1 from public.plan_reminder_log l where l.business_id = x.id and l.ends = x.subscription_ends and l.days_left = x.subscription_ends - current_date)
$$;
revoke execute on function public.plan_reminders_due() from public, anon, authenticated;

-- Team: add / edit a reseller, and put a shop under a reseller (or back to direct).
create or replace function public.admin_save_reseller(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid := nullif(p->>'id', '')::uuid; v_phone text := regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g');
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  if length(v_phone) = 10 then v_phone := '91' || v_phone; end if;
  if length(trim(coalesce(p->>'name', ''))) < 2 then raise exception 'Enter the reseller''s name'; end if;
  if v_phone !~ '^\d{11,15}$' then raise exception 'Enter a valid phone or WhatsApp number'; end if;
  if v is null then
    insert into public.resellers (name, phone, active, note, created_by)
    values (trim(p->>'name'), v_phone, coalesce((p->>'active')::boolean, true), coalesce(p->>'note', ''), auth.uid()) returning id into v;
  else
    update public.resellers set name = trim(p->>'name'), phone = v_phone, active = coalesce((p->>'active')::boolean, active), note = coalesce(p->>'note', note) where id = v;
    if not found then raise exception 'Reseller not found'; end if;
  end if;
  return v;
end $$;
grant execute on function public.admin_save_reseller(jsonb) to authenticated;

create or replace function public.admin_set_business_reseller(p_business uuid, p_reseller uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  if p_reseller is not null and not exists (select 1 from public.resellers where id = p_reseller) then raise exception 'Reseller not found'; end if;
  update public.businesses set reseller_id = p_reseller where id = p_business;
  if not found then raise exception 'Business not found'; end if;
end $$;
grant execute on function public.admin_set_business_reseller(uuid, uuid) to authenticated;
