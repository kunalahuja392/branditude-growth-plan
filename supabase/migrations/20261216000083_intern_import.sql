-- Intern portal: add people from an Excel sheet (in-admin function) with a starting password.
-- Anyone given a starting password this way must set their own password the first time they sign in.

alter table public.in_people add column if not exists must_change_pw boolean not null default false;

-- the signed-in person has set their own password
create or replace function public.in_pw_changed() returns void
language sql security definer set search_path = public as $$
  update public.in_people set must_change_pw = false where user_id = auth.uid()
$$;
revoke execute on function public.in_pw_changed() from public, anon;
grant execute on function public.in_pw_changed() to authenticated;

-- login id for an email (service role only, used by in-admin)
create or replace function public.in_auth_user(p_email text) returns uuid
language sql stable security definer set search_path = public, auth as $$
  select id from auth.users where lower(email) = lower(trim(p_email)) limit 1
$$;
revoke execute on function public.in_auth_user(text) from public, anon, authenticated;

-- is this login allowed to manage the portal? (service role passes the user id)
create or replace function public.in_mgr_of(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('super_admin', 'team') from public.profiles where id = p_user), false)
      or exists (select 1 from public.in_people where user_id = p_user and role = 'mentor' and status = 'active')
$$;
revoke execute on function public.in_mgr_of(uuid) from public, anon, authenticated;
