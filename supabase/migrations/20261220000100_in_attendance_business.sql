-- One click from the interns portal (Rules): create Branditude's own business in Growth Plan for attendance and link it,
-- so every intern becomes a staff member there and check-ins land in the Growth Plan attendance module.
create or replace function public.in_make_attendance_business(p_name text default 'Branditude Global') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_b uuid; v_pkg uuid; nm text := coalesce(nullif(trim(p_name), ''), 'Branditude Global'); r jsonb;
begin
  if not public.is_staff() then raise exception 'Only a Branditude team login can do this'; end if;
  select business_id into v_b from public.in_settings where id = 1;
  if v_b is not null then raise exception 'Attendance is already linked to a business'; end if;
  select id into v_b from public.businesses where lower(name) = lower(nm) limit 1;
  if v_b is null then
    select id into v_pkg from public.packages where lower(name) = 'pro' order by sort limit 1;
    insert into public.businesses (slug, name, owner_id, email, package_id, billing, status, subscription_ends, lifetime, needs_setup, city, addon_modules)
    values (public.slugify(nm) || '-' || substr(md5(random()::text), 1, 4), nm, auth.uid(), (select email from auth.users where id = auth.uid()),
            v_pkg, 'monthly', 'active', null, true, false, 'Nagpur', '{attendance}')
    returning id into v_b;
  end if;
  r := public.in_link_business(v_b);
  return r || jsonb_build_object('business_id', v_b, 'business_name', nm);
end $$;
revoke execute on function public.in_make_attendance_business(text) from public, anon;
grant execute on function public.in_make_attendance_business(text) to authenticated;
