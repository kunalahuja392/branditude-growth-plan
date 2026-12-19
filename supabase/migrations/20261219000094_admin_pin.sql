-- Admin PIN for the POS: reprinting a KOT (and later other sensitive POS actions) needs the owner's PIN.
-- Only a bcrypt hash is stored; nobody can read it back. 5 wrong tries lock it for 5 minutes.
do $$ begin if not exists (select 1 from pg_extension where extname = 'pgcrypto') then create extension pgcrypto with schema extensions; end if; end $$;

create table if not exists public.pos_pins (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  pin_hash text not null,
  fails int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.pos_pins enable row level security;   -- no policies: reached only through the functions below

create table if not exists public.pos_reprints (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  what text not null default 'kot',
  ref text,
  by_user uuid,
  at timestamptz not null default now()
);
alter table public.pos_reprints enable row level security;
drop policy if exists pos_reprints_read on public.pos_reprints;
create policy pos_reprints_read on public.pos_reprints for select using (public.is_staff() or public.is_member(business_id));

create or replace function public.pos_is_admin(p_business uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_staff() or exists (select 1 from public.business_members where business_id = p_business and user_id = auth.uid() and role in ('owner', 'admin'))
$$;

create or replace function public.pos_pin_status(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  return jsonb_build_object('set', exists (select 1 from public.pos_pins where business_id = p_business), 'admin', public.pos_is_admin(p_business));
end $$;

create or replace function public.pos_pin_set(p_business uuid, p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.pos_is_admin(p_business) then raise exception 'Only the owner or an admin can set the admin PIN'; end if;
  if p_pin !~ '^[0-9]{4,8}$' then raise exception 'The PIN must be 4 to 8 digits'; end if;
  insert into public.pos_pins (business_id, pin_hash, updated_by) values (p_business, crypt(p_pin, gen_salt('bf')), auth.uid())
  on conflict (business_id) do update set pin_hash = excluded.pin_hash, fails = 0, locked_until = null, updated_at = now(), updated_by = auth.uid();
end $$;

-- checks the PIN and logs the reprint; returns true when allowed
create or replace function public.pos_reprint_ok(p_business uuid, p_pin text, p_what text default 'kot', p_ref text default null) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare r public.pos_pins;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  select * into r from public.pos_pins where business_id = p_business for update;
  if r.business_id is null then
    if not public.pos_is_admin(p_business) then raise exception 'No admin PIN yet. Ask the owner to set one in ⚙ Bill settings.'; end if;
  else
    if r.locked_until > now() then raise exception 'Too many wrong PINs. Try again in a few minutes.'; end if;
    if coalesce(p_pin, '') = '' or crypt(p_pin, r.pin_hash) <> r.pin_hash then
      update public.pos_pins set fails = fails + 1, locked_until = case when fails + 1 >= 5 then now() + interval '5 minutes' end where business_id = p_business;
      return false;
    end if;
    update public.pos_pins set fails = 0, locked_until = null where business_id = p_business;
  end if;
  insert into public.pos_reprints (business_id, what, ref, by_user) values (p_business, left(coalesce(p_what, 'kot'), 20), left(p_ref, 120), auth.uid());
  return true;
end $$;

revoke execute on function public.pos_is_admin(uuid) from public, anon;
revoke execute on function public.pos_pin_status(uuid) from public, anon;
revoke execute on function public.pos_pin_set(uuid, text) from public, anon;
revoke execute on function public.pos_reprint_ok(uuid, text, text, text) from public, anon;
grant execute on function public.pos_is_admin(uuid), public.pos_pin_status(uuid), public.pos_pin_set(uuid, text), public.pos_reprint_ok(uuid, text, text, text) to authenticated;
