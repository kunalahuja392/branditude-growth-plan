-- Interns attendance on the Growth Plan rules + requests:
--  * late passes (≤15 min × 4, ≤30 min × 4 a month) and the same for leaving early (att_settings.early_passes)
--  * anything beyond needs the admin's approval: interns request leave / late arrival / early leaving from the portal,
--    the admin approves or declines; approvals are written to the Growth Plan attendance (mark, late_ok, early_ok).
alter table public.att_settings add column if not exists early_passes boolean not null default false;
alter table public.attendance add column if not exists late_ok boolean not null default false;
alter table public.attendance add column if not exists early_ok boolean not null default false;
alter table public.in_attendance add column if not exists late_ok boolean not null default false;
alter table public.in_attendance add column if not exists early_ok boolean not null default false;
alter table public.in_attendance add column if not exists leave text check (leave in ('paid', 'unpaid'));

-- rules incl. passes (any portal member)
create or replace function public.in_rules() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.in_settings; a public.att_settings; bn text;
begin
  if not (public.in_mgr() or public.in_member()) then raise exception 'Not allowed'; end if;
  select * into s from public.in_settings where id = 1;
  if s.business_id is not null then select * into a from public.att_settings where business_id = s.business_id; select name into bn from public.businesses where id = s.business_id; end if;
  return jsonb_build_object('linked', s.business_id is not null, 'business_id', s.business_id, 'business_name', bn,
    'shift_start', to_char(s.shift_start, 'HH24:MI'), 'shift_end', to_char(s.shift_end, 'HH24:MI'),
    'grace', coalesce(a.grace_minutes, s.grace_min), 'workdays', s.workdays,
    'geo_on', coalesce(a.geo_on, false), 'geo_lat', a.geo_lat, 'geo_lng', a.geo_lng, 'geo_radius', coalesce(a.geo_radius, 150),
    'passes', coalesce(a.late_rule = 'passes', false), 't1_min', coalesce(a.late_t1_min, 15), 't1_days', coalesce(a.late_t1_days, 4),
    't2_min', coalesce(a.late_t2_min, 30), 't2_days', coalesce(a.late_t2_days, 4), 'early_passes', coalesce(a.early_passes, false),
    'admin_name', case when public.in_mgr() then s.admin_name end, 'admin_phone', case when public.in_mgr() then s.admin_phone end,
    'summary_time', case when public.in_mgr() then to_char(s.summary_time, 'HH24:MI') end);
end $$;

-- admin sets the pass rules (writes the linked Growth Plan business's settings)
create or replace function public.in_passes_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare b uuid;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  select business_id into b from public.in_settings where id = 1;
  if b is null then raise exception 'Link the Growth Plan attendance module first (Rules)'; end if;
  insert into public.att_settings (business_id) values (b) on conflict (business_id) do nothing;
  update public.att_settings set
    late_rule = case when coalesce((p->>'passes')::boolean, true) then 'passes' else late_rule end,
    grace_minutes = greatest(0, least(120, coalesce((p->>'grace')::int, grace_minutes))),
    early_grace_minutes = greatest(0, least(120, coalesce((p->>'grace')::int, early_grace_minutes))),
    late_t1_min = coalesce((p->>'t1_min')::int, late_t1_min), late_t1_days = coalesce((p->>'t1_days')::int, late_t1_days),
    late_t2_min = coalesce((p->>'t2_min')::int, late_t2_min), late_t2_days = coalesce((p->>'t2_days')::int, late_t2_days),
    early_passes = coalesce((p->>'early_passes')::boolean, early_passes),
    late_makeup = coalesce((p->>'makeup')::boolean, late_makeup),
    count_early_leave = true, updated_at = now()
  where business_id = b;
  update public.in_settings set grace_min = coalesce((p->>'grace')::int, grace_min) where id = 1;
end $$;

-- ================================================================ requests
create table if not exists public.in_requests (
  id          uuid primary key default gen_random_uuid(),
  person_id   uuid not null references public.in_people(id) on delete cascade,
  kind        text not null check (kind in ('leave', 'late', 'early')),
  day_from    date not null,
  day_to      date not null,
  minutes     int check (minutes between 1 and 600),
  reason      text not null check (length(trim(reason)) between 3 and 1000),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  paid        boolean,
  admin_note  text not null default '',
  decided_by  uuid,
  decided_at  timestamptz,
  created_at  timestamptz not null default now(),
  check (day_to >= day_from and day_to - day_from <= 31)
);
create index if not exists in_requests_p on public.in_requests (person_id, created_at desc);
create index if not exists in_requests_pending on public.in_requests (status) where status = 'pending';
alter table public.in_requests enable row level security;
drop policy if exists in_req_read on public.in_requests;
create policy in_req_read on public.in_requests for select using (public.in_mgr() or person_id = public.in_my_id());
grant select on public.in_requests to authenticated;

create or replace function public.in_request_create(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); k text := p->>'kind'; f date := nullif(p->>'day_from', '')::date; t date; r uuid;
begin
  if me is null then raise exception 'You are not on the intern list'; end if;
  if k not in ('leave', 'late', 'early') then raise exception 'Choose leave, late arrival or early leaving'; end if;
  if f is null then raise exception 'Choose the date'; end if;
  t := coalesce(nullif(p->>'day_to', '')::date, f);
  if k <> 'leave' then t := f; end if;
  if f < public.in_today() - 7 then raise exception 'Requests can be made for the last 7 days at most'; end if;
  if exists (select 1 from public.in_requests where person_id = me and kind = k and status = 'pending' and daterange(day_from, day_to, '[]') && daterange(f, t, '[]'))
    then raise exception 'You already have a pending request for these dates'; end if;
  insert into public.in_requests (person_id, kind, day_from, day_to, minutes, reason)
  values (me, k, f, t, case when k = 'leave' then null else greatest(1, least(600, coalesce(nullif(p->>'minutes', '')::int, 30))) end, left(trim(coalesce(p->>'reason', '')), 1000))
  returning id into r;
  return r;
end $$;

create or replace function public.in_request_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.in_requests set status = 'cancelled' where id = p_id and person_id = public.in_my_id() and status = 'pending';
end $$;

-- approve / decline; approvals are written into the portal and the Growth Plan attendance
create or replace function public.in_request_decide(p_id uuid, p_ok boolean, p_note text default '', p_paid boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare q public.in_requests; s public.in_settings; pr public.in_people; d date; n int := 0;
begin
  if not public.in_mgr() then raise exception 'Only the admin can approve requests'; end if;
  select * into q from public.in_requests where id = p_id for update;
  if q.id is null then raise exception 'Request not found'; end if;
  if q.status <> 'pending' then raise exception 'This request was already %', q.status; end if;
  update public.in_requests set status = case when p_ok then 'approved' else 'declined' end, paid = case when q.kind = 'leave' and p_ok then p_paid end,
    admin_note = left(coalesce(p_note, ''), 500), decided_by = auth.uid(), decided_at = now() where id = p_id;
  if not p_ok then return jsonb_build_object('ok', true, 'status', 'declined'); end if;
  select * into s from public.in_settings where id = 1;
  select * into pr from public.in_people where id = q.person_id;
  for d in select g::date from generate_series(q.day_from, q.day_to, interval '1 day') g loop
    if q.kind = 'leave' and not (extract(dow from d)::int = any (s.workdays)) then continue; end if;
    insert into public.in_attendance (person_id, day, leave, late_ok, early_ok)
    values (q.person_id, d, case when q.kind = 'leave' then case when p_paid then 'paid' else 'unpaid' end end, q.kind = 'late', q.kind = 'early')
    on conflict (person_id, day) do update set
      leave = coalesce(excluded.leave, public.in_attendance.leave),
      late_ok = public.in_attendance.late_ok or excluded.late_ok, early_ok = public.in_attendance.early_ok or excluded.early_ok;
    if s.business_id is not null and pr.staff_id is not null then
      insert into public.attendance (business_id, staff_id, day, mark, late_ok, early_ok, source, note)
      values (s.business_id, pr.staff_id, d, case when q.kind = 'leave' then case when p_paid then 'paid_leave' else 'unpaid_leave' end end,
              q.kind = 'late', q.kind = 'early', 'interns', left('Approved: ' || q.reason, 200))
      on conflict (staff_id, day) do update set
        mark = coalesce(excluded.mark, public.attendance.mark),
        late_ok = public.attendance.late_ok or excluded.late_ok, early_ok = public.attendance.early_ok or excluded.early_ok, updated_at = now();
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'status', 'approved', 'days', n);
end $$;

revoke execute on function public.in_passes_save(jsonb), public.in_request_create(jsonb), public.in_request_cancel(uuid), public.in_request_decide(uuid, boolean, text, boolean) from public, anon;
grant execute on function public.in_passes_save(jsonb), public.in_request_create(jsonb), public.in_request_cancel(uuid), public.in_request_decide(uuid, boolean, text, boolean) to authenticated;

-- Growth Plan → portal sync now also carries leave and approvals (and no longer wipes a leave / approval-only day)
create or replace function public.in_att_from_growth() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid; lv text := case when new.mark = 'paid_leave' then 'paid' when new.mark in ('leave', 'unpaid_leave') then 'unpaid' end;
begin
  select id into pid from public.in_people where staff_id = new.staff_id;
  if pid is null then return new; end if;
  if new.check_in is null and lv is null and not new.late_ok and not new.early_ok then
    delete from public.in_attendance where person_id = pid and day = new.day; return new;
  end if;
  insert into public.in_attendance (person_id, day, check_in, check_out, mode, late, late_min, leave, late_ok, early_ok)
  values (pid, new.day, new.check_in, new.check_out, case when new.note ilike 'remote%' then 'remote' else 'office' end,
          new.check_in is not null and public.in_late_min(pid, new.check_in) > 0, case when new.check_in is not null then public.in_late_min(pid, new.check_in) else 0 end,
          lv, new.late_ok, new.early_ok)
  on conflict (person_id, day) do update set check_in = excluded.check_in, check_out = excluded.check_out, late = excluded.late, late_min = excluded.late_min,
    leave = excluded.leave, late_ok = excluded.late_ok, early_ok = excluded.early_ok;
  return new;
end $$;
drop trigger if exists in_att_from_growth on public.attendance;
create trigger in_att_from_growth after insert or update of check_in, check_out, mark, late_ok, early_ok on public.attendance
  for each row execute function public.in_att_from_growth();
