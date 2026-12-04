-- Attendance: dynamic check-in QR, staff see their own month (attendance + salary), and rules per employee.

-- 1. Dynamic QR: the shop screen shows a QR that changes every 30 seconds; when this is on, check-in needs a fresh code.
alter table public.att_settings add column if not exists qr_dynamic boolean not null default false;
-- staff can open "My attendance & salary" after entering their PIN (owner can switch it off)
alter table public.att_settings add column if not exists staff_view boolean not null default true;
-- the QR secret is kept apart so nobody (not even team logins) can read it and make codes at home
create table if not exists public.att_qr_secrets (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  secret      text not null default encode(gen_random_bytes(16), 'hex')
);
alter table public.att_qr_secrets enable row level security;   -- no policies: only these functions read it
revoke all on public.att_qr_secrets from public, anon, authenticated;

-- 3. Rules per employee: any of grace_minutes, late_allowed, late_rule, late_rule_value, count_early_leave, early_grace_minutes,
-- half_day_below_hours, absent_below_hours, overtime_on, overtime_after_min, overtime_multiplier, paid_leaves, geo_exempt.
-- Missing keys use the shop's rules.
alter table public.staff add column if not exists rules jsonb not null default '{}';
-- staff has column-level grants (PIN columns stay hidden), so the new column needs its own
grant select (rules), insert (rules), update (rules) on public.staff to authenticated;

create or replace function public.att_qr_code(b uuid, w bigint) returns text
language sql stable security definer set search_path = public as $$
  select upper(substr(md5(s.secret || ':' || w::text), 1, 8)) from public.att_qr_secrets s where s.business_id = b
$$;
revoke execute on function public.att_qr_code(uuid, bigint) from public, anon, authenticated;

-- For the shop screen: the current code (owner / staff with access to attendance)
create or replace function public.att_qr_token(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w bigint := floor(extract(epoch from now()) / 30);
begin
  if not (public.is_member(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  insert into public.att_qr_secrets (business_id) values (p_business) on conflict do nothing;
  return jsonb_build_object('token', public.att_qr_code(p_business, w), 'expires_in', 30 - (floor(extract(epoch from now()))::bigint % 30));
end $$;
revoke execute on function public.att_qr_token(uuid) from public, anon;
grant execute on function public.att_qr_token(uuid) to authenticated;

-- a code is good for about 2 minutes after it was shown (time to scan, type the PIN and tap)
create or replace function public.att_qr_ok(b uuid, tok text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(upper(trim(tok)), '') in (select public.att_qr_code(b, floor(extract(epoch from now()) / 30)::bigint - k) from generate_series(0, 4) k)
$$;
revoke execute on function public.att_qr_ok(uuid, text) from public, anon, authenticated;

-- check-in with QR code and per-employee rules
drop function if exists public.staff_punch(text, text, text, double precision, double precision);
create or replace function public.staff_punch(p_slug text, p_phone text, p_pin text, p_lat double precision default null, p_lng double precision default null, p_token text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b public.businesses; s public.staff; st public.att_settings; a public.attendance;
  v_now timestamptz := now(); v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_dist double precision; v_geo jsonb; v_late int; v_action text; v_grace int;
begin
  select * into b from public.businesses where slug = p_slug;
  if b.id is null or not public.biz_open(b.id) or not public.has_module(b.id, 'attendance') then raise exception 'Attendance is not available for this business'; end if;
  select * into s from public.staff where business_id = b.id and active and phone <> '' and phone = public.norm_phone(p_phone, coalesce(nullif(b.country_code,''),'91'));
  if s.id is null or s.pin_hash is null then raise exception 'Phone number or PIN is wrong'; end if;
  if s.locked_until is not null and s.locked_until > v_now then
    return jsonb_build_object('error', 'Too many wrong PINs. Try again in 15 minutes or ask the owner to reset it.');
  end if;
  if s.pin_hash <> public.pin_hash(s.id, coalesce(p_pin,'')) then
    update public.staff set failed_pins = failed_pins + 1,
      locked_until = case when failed_pins + 1 >= 5 then v_now + interval '15 minutes' else null end where id = s.id;
    return jsonb_build_object('error', case when s.failed_pins + 1 >= 5 then 'Too many wrong PINs. Try again in 15 minutes or ask the owner to reset it.' else 'Phone number or PIN is wrong' end);
  end if;
  update public.staff set failed_pins = 0, locked_until = null where id = s.id;

  select * into st from public.att_settings where business_id = b.id;
  if coalesce(st.qr_dynamic, false) and not public.att_qr_ok(b.id, p_token) then
    return jsonb_build_object('error', 'Scan the QR code on the shop screen again. It changes every 30 seconds.', 'need_qr', true);
  end if;
  if p_lat is not null and p_lng is not null then v_geo := jsonb_build_object('lat', p_lat, 'lng', p_lng); end if;
  if coalesce(st.geo_on, false) and st.geo_lat is not null and not coalesce((s.rules->>'geo_exempt')::boolean, false) then
    if p_lat is null or p_lng is null then raise exception 'Turn on location so we can confirm you are at the shop'; end if;
    v_dist := 6371000 * 2 * asin(sqrt(power(sin(radians(p_lat - st.geo_lat) / 2), 2) + cos(radians(st.geo_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - st.geo_lng) / 2), 2)));
    if v_dist > st.geo_radius then raise exception 'You seem to be % m away from the shop. Check in when you reach.', round(v_dist)::int; end if;
    v_geo := v_geo || jsonb_build_object('m', round(v_dist)::int);
  end if;

  select * into a from public.attendance where staff_id = s.id and day = v_day;
  if a.id is null or a.check_in is null then
    insert into public.attendance (business_id, staff_id, day, check_in, source, in_geo) values (b.id, s.id, v_day, v_now, case when coalesce(st.qr_dynamic, false) then 'qr' else 'self' end, v_geo)
    on conflict (staff_id, day) do update set check_in = v_now, source = excluded.source, in_geo = v_geo, updated_at = v_now;
    v_action := 'in';
  elsif a.check_out is null then
    if v_now - a.check_in < interval '2 minutes' then raise exception 'You already checked in at %', to_char(a.check_in at time zone 'Asia/Kolkata', 'HH12:MI AM'); end if;
    update public.attendance set check_out = v_now, out_geo = v_geo, updated_at = v_now where id = a.id;
    v_action := 'out';
  else
    raise exception 'You already checked out today at %', to_char(a.check_out at time zone 'Asia/Kolkata', 'HH12:MI AM');
  end if;
  v_grace := coalesce((s.rules->>'grace_minutes')::int, st.grace_minutes, 10);
  v_late := greatest(0, floor(extract(epoch from ((v_now at time zone 'Asia/Kolkata')::time - s.shift_start)) / 60)::int);
  return jsonb_build_object('action', v_action, 'name', s.name, 'time', to_char(v_now at time zone 'Asia/Kolkata', 'HH12:MI AM'),
    'late_minutes', case when v_action = 'in' and v_late > v_grace then v_late else 0 end, 'business', b.name, 'staff_view', coalesce(st.staff_view, true));
end $$;
revoke execute on function public.staff_punch(text, text, text, double precision, double precision, text) from public;
grant execute on function public.staff_punch(text, text, text, double precision, double precision, text) to anon, authenticated;

-- 2. Staff see their own month: attendance, holidays, their pay items and payslip. Same phone + PIN check and lockout as check-in.
create or replace function public.staff_me(p_slug text, p_phone text, p_pin text, p_month date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.businesses; s public.staff; st public.att_settings; m date; m2 date;
begin
  select * into b from public.businesses where slug = p_slug;
  if b.id is null or not public.biz_open(b.id) or not public.has_module(b.id, 'attendance') then raise exception 'Attendance is not available for this business'; end if;
  select * into s from public.staff where business_id = b.id and active and phone <> '' and phone = public.norm_phone(p_phone, coalesce(nullif(b.country_code,''),'91'));
  if s.id is null or s.pin_hash is null then raise exception 'Phone number or PIN is wrong'; end if;
  if s.locked_until is not null and s.locked_until > now() then return jsonb_build_object('error', 'Too many wrong PINs. Try again in 15 minutes or ask the owner to reset it.'); end if;
  if s.pin_hash <> public.pin_hash(s.id, coalesce(p_pin,'')) then
    update public.staff set failed_pins = failed_pins + 1, locked_until = case when failed_pins + 1 >= 5 then now() + interval '15 minutes' else null end where id = s.id;
    return jsonb_build_object('error', 'Phone number or PIN is wrong');
  end if;
  update public.staff set failed_pins = 0, locked_until = null where id = s.id;
  select * into st from public.att_settings where business_id = b.id;
  if not coalesce(st.staff_view, true) then return jsonb_build_object('error', 'Your shop has not turned on this page. Ask the owner.'); end if;
  m := date_trunc('month', coalesce(p_month, (now() at time zone 'Asia/Kolkata')::date))::date;
  if m < date_trunc('month', (now() at time zone 'Asia/Kolkata')::date - interval '12 months') then m := date_trunc('month', (now() at time zone 'Asia/Kolkata')::date)::date; end if;
  m2 := (m + interval '1 month')::date;
  return jsonb_build_object(
    'business', b.name, 'month', m,
    'staff', jsonb_build_object('id', s.id, 'name', s.name, 'designation', s.designation, 'pay_type', s.pay_type, 'pay_rate', s.pay_rate, 'shift_start', s.shift_start, 'shift_end', s.shift_end,
      'break_minutes', s.break_minutes, 'weekly_off', s.weekly_off, 'joined_on', s.joined_on, 'active', s.active, 'rules', s.rules),
    'settings', coalesce(to_jsonb(st) - 'geo_lat' - 'geo_lng' - 'business_id', '{}'::jsonb),
    'attendance', coalesce((select jsonb_agg(to_jsonb(a) - 'in_geo' - 'out_geo' order by a.day) from public.attendance a where a.staff_id = s.id and a.day >= m and a.day < m2), '[]'),
    'holidays', coalesce((select jsonb_agg(to_jsonb(h) order by h.day) from public.holidays h where h.business_id = b.id and h.day >= m and h.day < m2), '[]'),
    'adjustments', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from public.salary_adjustments x where x.staff_id = s.id and x.month = m), '[]'),
    'slip', (select jsonb_build_object('net', p.net, 'paid', p.paid, 'paid_on', p.paid_on, 'paid_mode', p.paid_mode) from public.salary_slips p where p.staff_id = s.id and p.month = m));
end $$;
revoke execute on function public.staff_me(text, text, text, date) from public;
grant execute on function public.staff_me(text, text, text, date) to anon, authenticated;
