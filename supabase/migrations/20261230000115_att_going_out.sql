-- =====================================================================================================
-- Attendance: staff can tap out when they go out during the day and tap back in (Glapss, 29 Dec 2026).
--
--  * att_settings.out_passes (off by default): only shops that turn it on see any change.
--  * attendance.outs: [{out, back}, ...] for the day. Time outside is not counted as work (payroll.js).
--  * staff_punch gets p_kind. With out_passes on and the staff member checked in:
--      - an open outing: the tap means "back in";
--      - no p_kind: returns {choose: true} so the page asks "Going out" or "Leaving for the day";
--      - p_kind 'out' starts an outing, anything else checks out for the day (as before).
--    Same PIN, changing-QR and location checks as before, on every tap. With out_passes off nothing changes.
--  To undo: recreate staff_punch from 20261205000050_attendance_qr_staffview_rules.sql (drop the 7-argument one).
-- =====================================================================================================
alter table public.att_settings add column if not exists out_passes boolean not null default false;
alter table public.attendance add column if not exists outs jsonb not null default '[]'::jsonb;

drop function if exists public.staff_punch(text, text, text, double precision, double precision, text);
create or replace function public.staff_punch(p_slug text, p_phone text, p_pin text, p_lat double precision default null, p_lng double precision default null, p_token text default null, p_kind text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  b public.businesses; s public.staff; st public.att_settings; a public.attendance;
  v_now timestamptz := now(); v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_dist double precision; v_geo jsonb; v_late int; v_action text; v_grace int; v_n int; v_open boolean;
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
  elsif a.check_out is null and coalesce(st.out_passes, false) then
    -- Going out during the day (shop setting): back in closes the open out; otherwise staff choose "going out" or "leaving for the day".
    v_n := jsonb_array_length(coalesce(a.outs, '[]'::jsonb)); v_open := v_n > 0 and (a.outs -> (v_n - 1) ->> 'back') is null;
    if v_open then
      if v_now - (a.outs -> (v_n - 1) ->> 'out')::timestamptz < interval '2 minutes' then raise exception 'You went out at %. Tap again when you are back.', to_char((a.outs -> (v_n - 1) ->> 'out')::timestamptz at time zone 'Asia/Kolkata', 'HH12:MI AM'); end if;
      update public.attendance set outs = jsonb_set(outs, array[(v_n - 1)::text, 'back'], to_jsonb(v_now)), updated_at = v_now where id = a.id;
      v_action := 'back';
    elsif p_kind is null then
      return jsonb_build_object('choose', true, 'name', s.name, 'business', b.name, 'since', to_char(a.check_in at time zone 'Asia/Kolkata', 'HH12:MI AM'));
    elsif v_now - greatest(a.check_in, coalesce((a.outs -> (v_n - 1) ->> 'back')::timestamptz, a.check_in)) < interval '2 minutes' then
      raise exception 'You just tapped at %. Try again in 2 minutes.', to_char(greatest(a.check_in, coalesce((a.outs -> (v_n - 1) ->> 'back')::timestamptz, a.check_in)) at time zone 'Asia/Kolkata', 'HH12:MI AM');
    elsif p_kind = 'out' then
      if v_n >= 20 then raise exception 'Too many outings today. Ask the owner to correct the day.'; end if;
      update public.attendance set outs = coalesce(outs, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('out', v_now)), updated_at = v_now where id = a.id;
      v_action := 'went_out';
    else
      update public.attendance set check_out = v_now, out_geo = v_geo, updated_at = v_now where id = a.id;
      v_action := 'out';
    end if;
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
revoke execute on function public.staff_punch(text, text, text, double precision, double precision, text, text) from public;
grant execute on function public.staff_punch(text, text, text, double precision, double precision, text, text) to anon, authenticated;
