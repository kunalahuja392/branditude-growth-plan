-- =====================================================================================================
-- Attendance: one employee, one phone (Kunal + Ankur/Glapss, 31 Dec 2026). For every shop with attendance.
--  * att_settings.phone_check (default ON): it only warns, never blocks.
--  * Each phone/browser gets its own random code from the server (returned by staff_punch, kept by the check-in page).
--    Only a hash of it (with the shop id) is stored. No IP address, no fingerprinting.
--  * staff.device_hash: the employee's phone, saved at the first check-in after this goes live.
--  * att_devices: every (shop, phone hash, employee) seen, to name the colleague whose phone was used.
--  * attendance.marks: red marks for the day [{t, act, kind:'new'|'other', other_id, other_name, dev, accepted?}].
--    Old days have none, so they never turn red.
--  * staff_punch keeps its exact behaviour (now staff_punch_core) and adds p_device; the warning is added after a
--    successful tap (check-in, check-out, going out, coming back).
--  * att_phone_accept / att_phone_reset: owner buttons, need the 'attendance' right (a "Check-in QR only" login can't).
-- To undo: drop function staff_punch(8 args), rename staff_punch_core back to staff_punch and grant it to anon,
-- authenticated; drop the two owner functions, the table and the columns.
-- =====================================================================================================
alter table public.att_settings add column if not exists phone_check boolean not null default true;
alter table public.staff add column if not exists device_hash text;
alter table public.staff add column if not exists device_set_at timestamptz;
-- staff columns are granted one by one: owners may read when the phone was saved (not the hash); both are written only by the functions below
grant select (device_set_at) on public.staff to authenticated;
alter table public.attendance add column if not exists marks jsonb not null default '[]'::jsonb;

create table if not exists public.att_devices (
  business_id uuid not null references public.businesses(id) on delete cascade,
  code_hash text not null,
  staff_id uuid not null references public.staff(id) on delete cascade,
  first_seen timestamptz not null default now(),
  primary key (business_id, code_hash, staff_id)
);
alter table public.att_devices enable row level security; -- no policies: only the functions below use it
revoke all on public.att_devices from anon, authenticated;

alter function public.staff_punch(text, text, text, double precision, double precision, text, text) rename to staff_punch_core;
revoke execute on function public.staff_punch_core(text, text, text, double precision, double precision, text, text) from public, anon, authenticated;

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

  if s.device_hash is null then
    update public.staff set device_hash = v_hash, device_set_at = now() where id = s.id;
  elsif s.device_hash <> v_hash then
    select id, name into v_other, v_oname from public.staff where business_id = b.id and device_hash = v_hash and id <> s.id limit 1;
    if v_other is null then
      select d.staff_id, x.name into v_other, v_oname from public.att_devices d join public.staff x on x.id = d.staff_id
       where d.business_id = b.id and d.code_hash = v_hash and d.staff_id <> s.id order by d.first_seen limit 1;
    end if;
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

-- Owner: "Accept as new phone" on a red mark. The mark stays, with the time it was accepted.
create or replace function public.att_phone_accept(p_attendance uuid, p_idx int) returns void
language plpgsql security definer set search_path = public as $$
declare a public.attendance; m jsonb;
begin
  select * into a from public.attendance where id = p_attendance;
  if a.id is null or not public.has_perm(a.business_id, 'attendance') then raise exception 'Not allowed'; end if;
  m := a.marks -> p_idx;
  if m is null or m->>'dev' is null then raise exception 'This mark was not found'; end if;
  update public.staff set device_hash = m->>'dev', device_set_at = now() where id = a.staff_id;
  update public.attendance set marks = jsonb_set(marks, array[p_idx::text, 'accepted'], to_jsonb(now())) where id = a.id;
end $$;

-- Owner: "Reset phone". The next check-in saves the phone used then.
create or replace function public.att_phone_reset(p_staff uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_biz uuid;
begin
  select business_id into v_biz from public.staff where id = p_staff;
  if v_biz is null or not public.has_perm(v_biz, 'attendance') then raise exception 'Not allowed'; end if;
  update public.staff set device_hash = null, device_set_at = null where id = p_staff;
end $$;
revoke execute on function public.att_phone_accept(uuid, int) from public, anon;
revoke execute on function public.att_phone_reset(uuid) from public, anon;
grant execute on function public.att_phone_accept(uuid, int) to authenticated;
grant execute on function public.att_phone_reset(uuid) to authenticated;
