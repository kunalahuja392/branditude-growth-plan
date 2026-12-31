-- =====================================================================================================
-- Phone check fix (31 Dec 2026): an employee's FIRST check-in from a colleague's phone was saved as their own phone
-- with no red mark. Now it shows "Marked from <colleague>'s phone" and their own phone is saved at their next tap
-- from a phone nobody else uses. Nothing else changes. To undo: re-run the staff_punch part of migration 118.
-- =====================================================================================================
create or replace function public.staff_punch(p_slug text, p_phone text, p_pin text, p_lat double precision default null, p_lng double precision default null,
  p_token text default null, p_kind text default null, p_device text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r jsonb; b public.businesses; s public.staff; v_on boolean; v_code text; v_hash text; v_other uuid; v_oname text; v_mark jsonb;
begin
  r := public.staff_punch_core(p_slug, p_phone, p_pin, p_lat, p_lng, p_token, p_kind);
  if not (r ? 'action') then return r; end if; -- errors and the "going out or leaving?" question pass through untouched
  select * into b from public.businesses where slug = p_slug;
  select coalesce((select phone_check from public.att_settings where business_id = b.id), true) into v_on;
  if not v_on then return r; end if;
  select * into s from public.staff where business_id = b.id and active and phone <> '' and phone = public.norm_phone(p_phone, coalesce(nullif(b.country_code,''),'91'));
  if s.id is null then return r; end if;

  v_code := case when p_device ~ '^[A-Za-z0-9_-]{24,100}$' then p_device else replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') end;
  v_hash := encode(sha256(convert_to(b.id::text || ':' || v_code, 'UTF8')), 'hex');
  r := r || jsonb_build_object('device', v_code, 'phone_check', true);

  if s.device_hash is distinct from v_hash then
    -- whose phone is this? (an employee's saved phone first, else whoever used it first)
    select id, name into v_other, v_oname from public.staff where business_id = b.id and device_hash = v_hash and id <> s.id limit 1;
    if v_other is null then
      select d.staff_id, x.name into v_other, v_oname from public.att_devices d join public.staff x on x.id = d.staff_id
       where d.business_id = b.id and d.code_hash = v_hash and d.staff_id <> s.id order by d.first_seen limit 1;
    end if;
  end if;
  if s.device_hash is null and v_other is null then
    -- first check-in on a phone nobody else uses: it becomes this employee's phone
    update public.staff set device_hash = v_hash, device_set_at = now() where id = s.id;
  elsif s.device_hash is distinct from v_hash then
    v_mark := jsonb_build_object('t', now(), 'act', r->>'action', 'kind', case when v_other is null then 'new' else 'other' end,
      'other_id', v_other, 'other_name', v_oname, 'dev', v_hash);
    update public.attendance set marks = coalesce(marks, '[]'::jsonb) || jsonb_build_array(v_mark)
     where staff_id = s.id and day = (now() at time zone 'Asia/Kolkata')::date;
  end if;
  insert into public.att_devices (business_id, code_hash, staff_id) values (b.id, v_hash, s.id) on conflict do nothing;
  return r;
end $$;
revoke execute on function public.staff_punch(text, text, text, double precision, double precision, text, text, text) from public;
grant execute on function public.staff_punch(text, text, text, double precision, double precision, text, text, text) to anon, authenticated;
