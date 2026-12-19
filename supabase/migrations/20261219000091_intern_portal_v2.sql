-- Intern portal v2 (interns.branditudeglobal.com)
-- Admin: dashboard, task assignment with groups and subtasks, clients pipeline with quotation, interns (attendance, clients, progress,
-- sales targets), calendar & meetings with WhatsApp reminders, check-in rules.
-- Interns: check in/out (on-time rule), mail, tasks ("working on" tick), clients, notifications, attendance, daily reports.
-- Attendance is linked to the Growth Plan staff-attendance module: interns become staff of Branditude's own business there,
-- every check-in/out is written to that module, and the shift time / grace / office location rules are read from it,
-- so a change made in either place shows in both.

-- ================================================================ groups & settings
create table if not exists public.in_groups (
  id         uuid primary key default gen_random_uuid(),
  no         int not null unique check (no between 1 and 999),
  name       text not null default '' check (length(name) <= 60),
  created_at timestamptz not null default now()
);
alter table public.in_people add column if not exists group_id uuid references public.in_groups(id) on delete set null;
alter table public.in_people add column if not exists staff_id uuid references public.staff(id) on delete set null;

create table if not exists public.in_settings (
  id              int primary key default 1 check (id = 1),
  business_id     uuid references public.businesses(id) on delete set null,   -- Branditude's own business in Growth Plan (attendance module)
  shift_start     time not null default '10:00',
  shift_end       time not null default '18:00',
  grace_min       int  not null default 10 check (grace_min between 0 and 240),
  workdays        int[] not null default '{1,2,3,4,5,6}',                     -- 0 = Sunday … 6 = Saturday
  admin_name      text not null default 'Kunal Ahuja',
  admin_phone     text not null default '918855837148',
  summary_time    time not null default '19:30',
  summary_sent_on date,
  updated_at      timestamptz not null default now()
);
insert into public.in_settings (id) values (1) on conflict (id) do nothing;

alter table public.in_attendance add column if not exists late boolean not null default false;
alter table public.in_attendance add column if not exists late_min int not null default 0;
alter table public.in_attendance add column if not exists in_geo jsonb;

-- ================================================================ tasks: groups, subtasks, start date, voice transcript, links, login details
alter table public.in_tasks add column if not exists parent_id   uuid references public.in_tasks(id) on delete cascade;
alter table public.in_tasks add column if not exists group_id    uuid references public.in_groups(id) on delete set null;
alter table public.in_tasks add column if not exists batch       uuid;
alter table public.in_tasks add column if not exists start_date  date;
alter table public.in_tasks add column if not exists transcript  text not null default '' check (length(transcript) <= 6000);
alter table public.in_tasks add column if not exists ref_link    text not null default '' check (length(ref_link) <= 1000);
alter table public.in_tasks add column if not exists cred_email  text not null default '' check (length(cred_email) <= 200);
alter table public.in_tasks add column if not exists cred_password text not null default '' check (length(cred_password) <= 200);
alter table public.in_tasks add column if not exists reminded_on date;
create index if not exists in_tasks_parent on public.in_tasks (parent_id);
create index if not exists in_tasks_due on public.in_tasks (due_date) where status <> 'done';

-- ================================================================ clients
create table if not exists public.in_clients (
  id           uuid primary key default gen_random_uuid(),
  sr           bigint generated always as identity,
  name         text not null check (length(trim(name)) between 1 and 120),
  phone        text not null default '' check (length(phone) <= 20),
  business     text not null default '' check (length(business) <= 120),
  status       text not null default 'validated' check (status in ('validated','demo_booked','free_trial','followed_up','quotation','continued','dropped')),
  followups    int  not null default 0 check (followups between 0 and 999),
  arrive_date  date not null default ((now() at time zone 'Asia/Kolkata')::date),
  person_id    uuid references public.in_people(id) on delete set null,      -- intern handling this client
  group_id     uuid references public.in_groups(id) on delete set null,
  notes        text not null default '' check (length(notes) <= 3000),
  status_at    timestamptz not null default now(),
  continued_at timestamptz,
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists in_clients_person on public.in_clients (person_id, status);
create table if not exists public.in_client_log (
  id         bigserial primary key,
  client_id  uuid not null references public.in_clients(id) on delete cascade,
  status     text not null,
  note       text not null default '',
  by_person  uuid references public.in_people(id) on delete set null,
  by_user    uuid default auth.uid(),
  at         timestamptz not null default now()
);
create index if not exists in_client_log_c on public.in_client_log (client_id, at);

-- sales target per intern per month (number of clients that continue)
create table if not exists public.in_targets (
  person_id uuid not null references public.in_people(id) on delete cascade,
  month     date not null,
  clients   int  not null default 0 check (clients between 0 and 1000),
  primary key (person_id, month)
);

-- quotations (prices are always read live from the Growth Plan price list at the moment the quote is made)
create table if not exists public.in_quotes (
  id         uuid primary key default gen_random_uuid(),
  no         bigint generated always as identity,
  client_id  uuid references public.in_clients(id) on delete set null,
  to_name    text not null default '',
  lines      jsonb not null default '[]',
  coupon     text not null default '',
  subtotal   numeric(12,2) not null default 0,
  discount   numeric(12,2) not null default 0,
  gst        numeric(12,2) not null default 0,
  total      numeric(12,2) not null default 0,
  valid_till date,
  note       text not null default '',
  by_person  uuid references public.in_people(id) on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

-- ================================================================ calendar (admin): meetings & daily work
create table if not exists public.in_meetings (
  id            uuid primary key default gen_random_uuid(),
  title         text not null check (length(trim(title)) between 1 and 160),
  with_name     text not null default '' check (length(with_name) <= 120),
  with_phone    text not null default '' check (length(with_phone) <= 20),
  starts_at     timestamptz not null,
  minutes       int not null default 30 check (minutes between 5 and 600),
  place         text not null default '' check (length(place) <= 300),          -- address or video link
  notes         text not null default '' check (length(notes) <= 2000),
  status        text not null default 'scheduled' check (status in ('scheduled','change_requested','guest_suggesting','guest_suggested','cancelled','done')),
  new_starts_at timestamptz,
  change_reason text not null default '',
  guest_reply   text not null default '',
  rem_guest_at  timestamptz,
  rem_owner_at  timestamptz,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now()
);
create index if not exists in_meetings_start on public.in_meetings (starts_at);
create table if not exists public.in_agenda (
  id         uuid primary key default gen_random_uuid(),
  day        date not null default ((now() at time zone 'Asia/Kolkata')::date),
  at         time,
  title      text not null check (length(trim(title)) between 1 and 200),
  done       boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists in_agenda_day on public.in_agenda (day);

-- ================================================================ WhatsApp queue (sent by the in-notify edge function from Branditude's number)
create table if not exists public.in_wa_queue (
  id         bigserial primary key,
  kind       text not null,                          -- template name
  to_phone   text not null,
  params     text[] not null default '{}',
  buttons    text[] not null default '{}',           -- quick-reply payloads
  ref        uuid,
  status     text not null default 'queued' check (status in ('queued','sending','sent','failed','skipped')),
  error      text not null default '',
  tries      int not null default 0,
  send_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at    timestamptz
);
create index if not exists in_wa_queue_due on public.in_wa_queue (send_after) where status = 'queued';
alter table public.wa_templates add column if not exists buttons text[] not null default '{}';

-- ================================================================ row security
alter table public.in_groups enable row level security;
alter table public.in_settings enable row level security;
alter table public.in_clients enable row level security;
alter table public.in_client_log enable row level security;
alter table public.in_targets enable row level security;
alter table public.in_quotes enable row level security;
alter table public.in_meetings enable row level security;
alter table public.in_agenda enable row level security;
alter table public.in_wa_queue enable row level security;
do $$ declare t text; begin
  foreach t in array array['in_groups','in_settings','in_clients','in_client_log','in_targets','in_quotes','in_meetings','in_agenda','in_wa_queue'] loop
    execute format('drop policy if exists in_read on public.%I', t);
    execute format('drop policy if exists in_mgr_write on public.%I', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
create policy in_read on public.in_groups for select using (public.in_mgr() or public.in_member());
create policy in_mgr_write on public.in_groups for all using (public.in_mgr()) with check (public.in_mgr());
create policy in_read on public.in_settings for select using (public.in_mgr());
create policy in_mgr_write on public.in_settings for update using (public.in_mgr()) with check (public.in_mgr());
-- interns see and work only their own clients (changes go through in_client_save)
create policy in_read on public.in_clients for select using (public.in_mgr() or person_id = public.in_my_id());
create policy in_mgr_write on public.in_clients for delete using (public.in_mgr());
create policy in_read on public.in_client_log for select using (public.in_mgr() or client_id in (select id from public.in_clients where person_id = public.in_my_id()));
create policy in_read on public.in_targets for select using (public.in_mgr() or person_id = public.in_my_id());
create policy in_mgr_write on public.in_targets for all using (public.in_mgr()) with check (public.in_mgr());
create policy in_read on public.in_quotes for select using (public.in_mgr() or by_person = public.in_my_id());
create policy in_read on public.in_meetings for select using (public.in_mgr());
create policy in_mgr_write on public.in_meetings for all using (public.in_mgr()) with check (public.in_mgr());
create policy in_read on public.in_agenda for select using (public.in_mgr());
create policy in_mgr_write on public.in_agenda for all using (public.in_mgr()) with check (public.in_mgr());
create policy in_read on public.in_wa_queue for select using (public.in_mgr());
grant select, insert, update, delete on public.in_groups, public.in_targets, public.in_meetings, public.in_agenda to authenticated;
grant select, update on public.in_settings to authenticated;
grant select, delete on public.in_clients to authenticated;
grant select on public.in_client_log, public.in_quotes, public.in_wa_queue to authenticated;

-- ================================================================ WhatsApp helpers
create or replace function public.in_phone(p text) returns text language sql immutable as $$
  select case when length(d) = 10 then '91' || d when length(d) between 11 and 15 then d else '' end
    from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') d) x
$$;
create or replace function public.in_wa(p_kind text, p_phone text, p_params text[], p_buttons text[] default '{}', p_ref uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare ph text := public.in_phone(p_phone);
begin
  if ph = '' then return; end if;
  insert into public.in_wa_queue (kind, to_phone, params, buttons, ref) values (p_kind, ph, p_params, coalesce(p_buttons, '{}'), p_ref);
end $$;
revoke execute on function public.in_wa(text, text, text[], text[], uuid) from public, anon, authenticated;
create or replace function public.in_when(t timestamptz) returns text language sql stable as $$
  select to_char(t at time zone 'Asia/Kolkata', 'Dy DD Mon, HH12:MI AM')
$$;
create or replace function public.in_first(n text) returns text language sql immutable as $$ select coalesce(nullif(split_part(trim(coalesce(n, '')), ' ', 1), ''), 'there') $$;

-- ================================================================ rules & the Growth Plan attendance link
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
    'admin_name', case when public.in_mgr() then s.admin_name end, 'admin_phone', case when public.in_mgr() then s.admin_phone end,
    'summary_time', case when public.in_mgr() then to_char(s.summary_time, 'HH24:MI') end);
end $$;

-- make sure every active intern / mentor has a staff row in the linked Growth Plan business
create or replace function public.in_sync_staff(p_person uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare s public.in_settings; p record; sid uuid; ph text; n int := 0;
begin
  select * into s from public.in_settings where id = 1;
  if s.business_id is null then return 0; end if;
  for p in select * from public.in_people where (p_person is null or id = p_person) loop
    sid := null;
    if p.staff_id is not null then select id into sid from public.staff where id = p.staff_id and business_id = s.business_id; end if;
    ph := public.in_phone(p.phone);
    if sid is null and ph <> '' then select id into sid from public.staff where business_id = s.business_id and active and phone = ph limit 1; end if;
    if sid is null then
      if p.status <> 'active' then continue; end if;
      insert into public.staff (business_id, name, phone, designation, pay_type, pay_rate, shift_start, shift_end, weekly_off, joined_on)
      values (s.business_id, left(p.name, 80), ph, case when p.role = 'mentor' then 'Mentor' else 'Intern' end || case when p.team <> '' then ' · ' || p.team else '' end,
              'monthly', coalesce(p.stipend, 0), s.shift_start, s.shift_end,
              array(select d from generate_series(0, 6) d where not d = any (s.workdays)), coalesce(p.start_date, public.in_today()))
      returning id into sid;
      n := n + 1;
    else
      update public.staff set name = left(p.name, 80), active = (p.status = 'active'), pay_rate = coalesce(p.stipend, pay_rate) where id = sid;
    end if;
    if p.staff_id is distinct from sid then update public.in_people set staff_id = sid where id = p.id; end if;
  end loop;
  return n;
end $$;
revoke execute on function public.in_sync_staff(uuid) from public, anon, authenticated;

create or replace function public.in_people_staff_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 then return new; end if;
  perform public.in_sync_staff(new.id);
  return new;
end $$;
drop trigger if exists in_people_staff on public.in_people;
create trigger in_people_staff after insert or update of name, phone, status, stipend, role, team on public.in_people
  for each row execute function public.in_people_staff_sync();

-- link the portal to Branditude's own Growth Plan business (Branditude team only)
create or replace function public.in_link_business(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_staff() then raise exception 'Only a Branditude team login can link the attendance module'; end if;
  if p_business is not null and not exists (select 1 from public.businesses where id = p_business) then raise exception 'Business not found'; end if;
  update public.in_settings set business_id = p_business, updated_at = now() where id = 1;
  if p_business is null then update public.in_people set staff_id = null; return jsonb_build_object('linked', false); end if;
  insert into public.att_settings (business_id, grace_minutes) select p_business, grace_min from public.in_settings where id = 1 on conflict (business_id) do nothing;
  n := public.in_sync_staff(null);
  return jsonb_build_object('linked', true, 'staff_added', n);
end $$;

-- rules: shift time, grace, working days, office location (written into the Growth Plan module when linked)
create or replace function public.in_rules_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.in_settings;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  update public.in_settings set
    shift_start = coalesce(nullif(p->>'shift_start', '')::time, shift_start),
    shift_end = coalesce(nullif(p->>'shift_end', '')::time, shift_end),
    grace_min = greatest(0, least(240, coalesce(nullif(p->>'grace', '')::int, grace_min))),
    workdays = coalesce((select array_agg(x::int order by x::int) from jsonb_array_elements_text(p->'workdays') x where x ~ '^[0-6]$'), workdays),
    admin_name = coalesce(nullif(trim(p->>'admin_name'), ''), admin_name),
    admin_phone = coalesce(nullif(public.in_phone(p->>'admin_phone'), ''), admin_phone),
    summary_time = coalesce(nullif(p->>'summary_time', '')::time, summary_time),
    updated_at = now()
  where id = 1 returning * into s;
  if s.business_id is not null then
    insert into public.att_settings (business_id) values (s.business_id) on conflict (business_id) do nothing;
    update public.att_settings set grace_minutes = s.grace_min,
      geo_on = coalesce((p->>'geo_on')::boolean, geo_on),
      geo_lat = case when p ? 'geo_lat' then nullif(p->>'geo_lat', '')::float8 else geo_lat end,
      geo_lng = case when p ? 'geo_lng' then nullif(p->>'geo_lng', '')::float8 else geo_lng end,
      geo_radius = greatest(30, least(5000, coalesce(nullif(p->>'geo_radius', '')::int, geo_radius))), updated_at = now()
    where business_id = s.business_id;
    update public.staff set shift_start = s.shift_start, shift_end = s.shift_end,
      weekly_off = array(select d from generate_series(0, 6) d where not d = any (s.workdays))
     where id in (select staff_id from public.in_people where staff_id is not null);
  end if;
  return public.in_rules();
end $$;

-- minutes late for a check-in time (shift start from the person's Growth Plan staff row when linked)
create or replace function public.in_late_min(p_person uuid, p_at timestamptz) returns int
language plpgsql stable security definer set search_path = public as $$
declare s public.in_settings; st time; g int; t time := (p_at at time zone 'Asia/Kolkata')::time;
begin
  select * into s from public.in_settings where id = 1;
  st := s.shift_start; g := s.grace_min;
  if s.business_id is not null then
    select coalesce(f.shift_start, st) into st from public.in_people p join public.staff f on f.id = p.staff_id where p.id = p_person;
    select coalesce(a.grace_minutes, g) into g from public.att_settings a where a.business_id = s.business_id;
  end if;
  if t <= st + make_interval(mins => g) then return 0; end if;
  return floor(extract(epoch from (t - st)) / 60)::int;
end $$;

-- check in / check out (replaces the old 2-argument version)
drop function if exists public.in_check(text, text);
create or replace function public.in_check(p_mode text default 'office', p_note text default '', p_lat float8 default null, p_lng float8 default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := public.in_my_id(); a public.in_attendance; s public.in_settings; g public.att_settings; pr public.in_people; dist float8; geo jsonb; lm int;
begin
  if v is null then raise exception 'You are not on the intern list. Ask your mentor to add your email.'; end if;
  select * into pr from public.in_people where id = v;
  select * into s from public.in_settings where id = 1;
  if s.business_id is not null then select * into g from public.att_settings where business_id = s.business_id; end if;
  geo := case when p_lat is not null and p_lng is not null then jsonb_build_object('lat', p_lat, 'lng', p_lng) end;
  -- office location rule from the Growth Plan module
  if coalesce(p_mode, 'office') = 'office' and coalesce(g.geo_on, false) and g.geo_lat is not null then
    if p_lat is null then raise exception 'Allow location to check in at the office, or choose Remote'; end if;
    dist := 6371000 * 2 * asin(sqrt(power(sin(radians(p_lat - g.geo_lat) / 2), 2) + cos(radians(g.geo_lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - g.geo_lng) / 2), 2)));
    if dist > g.geo_radius then raise exception 'You are % m from the office. Check in at the office, or choose Remote.', round(dist); end if;
  end if;
  select * into a from public.in_attendance where person_id = v and day = public.in_today() for update;
  if a.person_id is null then
    lm := public.in_late_min(v, now());
    insert into public.in_attendance (person_id, day, check_in, mode, note, late, late_min, in_geo)
    values (v, public.in_today(), now(), coalesce(nullif(p_mode, ''), 'office'), left(coalesce(p_note, ''), 300), lm > 0, lm, geo) returning * into a;
    if s.business_id is not null and pr.staff_id is not null then
      insert into public.attendance (business_id, staff_id, day, check_in, source, in_geo, note)
      values (s.business_id, pr.staff_id, a.day, a.check_in, 'interns', geo, case when a.mode = 'remote' then 'Remote' else '' end)
      on conflict (staff_id, day) do update set check_in = coalesce(public.attendance.check_in, excluded.check_in), in_geo = coalesce(public.attendance.in_geo, excluded.in_geo), updated_at = now();
    end if;
  elsif a.check_out is null then
    if now() - a.check_in < interval '1 minute' then raise exception 'You just checked in'; end if;
    update public.in_attendance set check_out = now(), note = case when coalesce(p_note, '') <> '' then left(p_note, 300) else note end where person_id = v and day = a.day returning * into a;
    if s.business_id is not null and pr.staff_id is not null then
      update public.attendance set check_out = a.check_out, out_geo = geo, updated_at = now() where staff_id = pr.staff_id and day = a.day;
    end if;
  else
    raise exception 'You have already checked out today';
  end if;
  return to_jsonb(a);
end $$;

-- edits made in the Growth Plan attendance screen flow back into the portal
create or replace function public.in_att_from_growth() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  select id into pid from public.in_people where staff_id = new.staff_id;
  if pid is null then return new; end if;
  if new.check_in is null then delete from public.in_attendance where person_id = pid and day = new.day; return new; end if;
  insert into public.in_attendance (person_id, day, check_in, check_out, mode, late, late_min)
  values (pid, new.day, new.check_in, new.check_out, case when new.note ilike 'remote%' then 'remote' else 'office' end, public.in_late_min(pid, new.check_in) > 0, public.in_late_min(pid, new.check_in))
  on conflict (person_id, day) do update set check_in = excluded.check_in, check_out = excluded.check_out, late = excluded.late, late_min = excluded.late_min
   where public.in_attendance.check_in is distinct from excluded.check_in or public.in_attendance.check_out is distinct from excluded.check_out;
  return new;
end $$;
drop trigger if exists in_att_from_growth on public.attendance;
create trigger in_att_from_growth after insert or update of check_in, check_out on public.attendance
  for each row execute function public.in_att_from_growth();

-- ================================================================ tasks
create or replace function public.in_task_create(p_people uuid[], p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x uuid; n int := 0; me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); f jsonb := coalesce(p->'files', '[]');
  grp uuid := nullif(p->>'group_id', '')::uuid; par public.in_tasks; b uuid := gen_random_uuid(); ppl uuid[] := coalesce(p_people, '{}');
  sd date := nullif(p->>'start_date', '')::date; dd date := nullif(p->>'due_date', '')::date; t public.in_tasks; pr public.in_people;
begin
  if me is null and not mgr then raise exception 'You are not on the intern list'; end if;
  if coalesce(trim(p->>'title'), '') = '' then raise exception 'Say or type what the task is'; end if;
  if jsonb_typeof(f) <> 'array' or jsonb_array_length(f) > 10 then raise exception 'Up to 10 photos or voice notes'; end if;
  if exists (select 1 from jsonb_array_elements(f) e where e->>'kind' not in ('photo', 'voice') or (e->>'path') not like auth.uid()::text || '/%') then raise exception 'Bad attachment'; end if;
  if sd is not null and dd is not null and dd < sd then raise exception 'The deadline is before the start date'; end if;
  if grp is not null then
    if not mgr then raise exception 'Only the admin can give tasks to a group'; end if;
    ppl := ppl || array(select id from public.in_people where group_id = grp and status = 'active' and not id = any (ppl));
  end if;
  if nullif(p->>'parent_id', '') is not null then
    select * into par from public.in_tasks where id = (p->>'parent_id')::uuid;
    if par.id is null then raise exception 'Main task not found'; end if;
    if not mgr then raise exception 'Only the admin can add subtasks'; end if;
    if coalesce(array_length(ppl, 1), 0) <> 1 then raise exception 'A subtask goes to one intern'; end if;
    grp := coalesce(grp, par.group_id); b := par.batch;
  end if;
  foreach x in array ppl loop
    select * into pr from public.in_people where id = x and status = 'active';
    if pr.id is null then raise exception 'Person not found'; end if;
    insert into public.in_tasks (person_id, title, details, due_date, start_date, priority, points, files, from_person, parent_id, group_id, batch, transcript, ref_link, cred_email, cred_password)
    values (x, left(trim(p->>'title'), 160), coalesce(p->>'details', ''), dd, sd, coalesce(nullif(p->>'priority', ''), 'normal'),
            case when mgr then coalesce(nullif(p->>'points', '')::int, 10) else 0 end, f, me, par.id, grp, b,
            left(coalesce(p->>'transcript', ''), 6000), left(coalesce(p->>'ref_link', ''), 1000),
            case when mgr then left(coalesce(p->>'cred_email', ''), 200) else '' end, case when mgr then left(coalesce(p->>'cred_password', ''), 200) else '' end)
    returning * into t;
    perform public.in_wa('in_task_assigned', pr.phone, array[public.in_first(pr.name), t.title,
      coalesce(to_char(t.start_date, 'DD Mon YYYY'), 'Today'), coalesce(to_char(t.due_date, 'DD Mon YYYY'), 'No deadline')]);
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Choose who the task is for'; end if;
  return n;
end $$;

-- task summary for the admin dashboard: totals and by group
create or replace function public.in_task_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d date := public.in_today(); r jsonb;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  with t as (
    select x.*, case when x.status = 'done' then 'completed' when x.due_date < d then 'overdue' when x.status in ('doing','review') then 'in_progress' else 'pending' end k
      from public.in_tasks x),
  agg as (select g.id, g.no, g.name, count(t.*) total,
      count(*) filter (where t.k = 'pending') pending, count(*) filter (where t.k = 'completed') completed,
      count(*) filter (where t.k = 'overdue') overdue, count(*) filter (where t.k = 'in_progress') in_progress
    from t left join public.in_groups g on g.id = t.group_id group by g.id, g.no, g.name)
  select jsonb_build_object(
    'total', (select count(*) from t), 'pending', (select count(*) from t where k = 'pending'), 'completed', (select count(*) from t where k = 'completed'),
    'overdue', (select count(*) from t where k = 'overdue'), 'in_progress', (select count(*) from t where k = 'in_progress'),
    'today', jsonb_build_object('given', (select count(*) from t where (t.created_at at time zone 'Asia/Kolkata')::date = d),
                                'completed', (select count(*) from t where t.status = 'done' and (t.reviewed_at at time zone 'Asia/Kolkata')::date = d),
                                'due', (select count(*) from t where t.due_date = d and t.status <> 'done')),
    'groups', coalesce((select jsonb_agg(to_jsonb(agg) order by agg.no nulls last) from agg), '[]')) into r;
  return r;
end $$;

-- ================================================================ clients
create or replace function public.in_client_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); c public.in_clients; old public.in_clients; st text := nullif(p->>'status', '');
  pid uuid; adm public.in_settings; pr public.in_people;
begin
  if me is null and not mgr then raise exception 'Not allowed'; end if;
  if st is not null and st not in ('validated','demo_booked','free_trial','followed_up','quotation','continued','dropped') then raise exception 'Unknown status'; end if;
  if nullif(p->>'id', '') is not null then
    select * into old from public.in_clients where id = (p->>'id')::uuid for update;
    if old.id is null or (not mgr and old.person_id is distinct from me) then raise exception 'Not allowed'; end if;
  end if;
  pid := case when mgr then case when p ? 'person_id' then nullif(p->>'person_id', '')::uuid else old.person_id end else me end;
  if old.id is null then
    if coalesce(trim(p->>'name'), '') = '' then raise exception 'Enter the client name'; end if;
    insert into public.in_clients (name, phone, business, status, arrive_date, person_id, group_id, notes)
    values (left(trim(p->>'name'), 120), left(regexp_replace(coalesce(p->>'phone', ''), '[^\d+]', '', 'g'), 20), left(coalesce(p->>'business', ''), 120), coalesce(st, 'validated'),
            coalesce(nullif(p->>'arrive_date', '')::date, public.in_today()), pid,
            case when mgr then nullif(p->>'group_id', '')::uuid else (select group_id from public.in_people where id = me) end, left(coalesce(p->>'notes', ''), 3000))
    returning * into c;
    insert into public.in_client_log (client_id, status, note, by_person) values (c.id, c.status, 'Added', me);
  else
    update public.in_clients set
      name = coalesce(nullif(left(trim(p->>'name'), 120), ''), name),
      phone = case when p ? 'phone' then left(regexp_replace(coalesce(p->>'phone', ''), '[^\d+]', '', 'g'), 20) else phone end,
      business = case when p ? 'business' then left(coalesce(p->>'business', ''), 120) else business end,
      arrive_date = coalesce(nullif(p->>'arrive_date', '')::date, arrive_date),
      notes = case when p ? 'notes' then left(coalesce(p->>'notes', ''), 3000) else notes end,
      person_id = pid,
      group_id = case when mgr and p ? 'group_id' then nullif(p->>'group_id', '')::uuid else group_id end,
      status = coalesce(st, status),
      status_at = case when st is not null and st <> status then now() else status_at end,
      followups = case when st = 'followed_up' and status <> 'followed_up' then followups + 1 else followups end,
      continued_at = case when st = 'continued' and status <> 'continued' then now() when st is not null and st <> 'continued' then null else continued_at end
    where id = old.id returning * into c;
    if c.status <> old.status then insert into public.in_client_log (client_id, status, note, by_person) values (c.id, c.status, left(coalesce(p->>'log_note', ''), 500), me); end if;
  end if;
  -- WhatsApp to the admin when a client continues with Branditude
  if c.status = 'continued' and (old.id is null or old.status <> 'continued') then
    select * into adm from public.in_settings where id = 1; select * into pr from public.in_people where id = c.person_id;
    perform public.in_wa('in_client_won', adm.admin_phone, array[public.in_first(adm.admin_name), c.name || case when c.business <> '' then ' (' || c.business || ')' else '' end,
      coalesce(pr.name, 'Branditude team'), coalesce(nullif(c.phone, ''), '—'), to_char(public.in_today(), 'DD Mon YYYY')]);
  end if;
  return to_jsonb(c);
end $$;

-- one more follow-up message sent to the client
create or replace function public.in_client_followup(p_client uuid, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); c public.in_clients;
begin
  select * into c from public.in_clients where id = p_client for update;
  if c.id is null or (not public.in_mgr() and c.person_id is distinct from me) then raise exception 'Not allowed'; end if;
  update public.in_clients set followups = followups + 1,
    status = case when status in ('validated','demo_booked','free_trial') then 'followed_up' else status end,
    status_at = case when status in ('validated','demo_booked','free_trial') then now() else status_at end
   where id = p_client returning * into c;
  insert into public.in_client_log (client_id, status, note, by_person) values (c.id, c.status, 'Follow-up #' || c.followups || case when coalesce(p_note, '') <> '' then ': ' || left(p_note, 400) else '' end, me);
  return to_jsonb(c);
end $$;

-- leaderboard: interns ranked by clients who continued with Branditude (admin only)
create or replace function public.in_client_board(p_month date default null) returns table (person_id uuid, name text, group_no int, continued int, continued_all int, clients int, target int)
language sql stable security definer set search_path = public as $$
  with m as (select date_trunc('month', coalesce(p_month, public.in_today()))::date s)
  select p.id, p.name, g.no,
    (select count(*) from public.in_clients c, m where c.person_id = p.id and c.status = 'continued' and (c.continued_at at time zone 'Asia/Kolkata')::date >= m.s and (c.continued_at at time zone 'Asia/Kolkata')::date < (m.s + interval '1 month')::date)::int,
    (select count(*) from public.in_clients c where c.person_id = p.id and c.status = 'continued')::int,
    (select count(*) from public.in_clients c where c.person_id = p.id)::int,
    coalesce((select t.clients from public.in_targets t, m where t.person_id = p.id and t.month = m.s), 0)
  from public.in_people p left join public.in_groups g on g.id = p.group_id
  where p.status = 'active' and p.role = 'intern' and public.in_mgr()
  order by 4 desc, 5 desc, 2
$$;

-- ================================================================ quotation: live prices from the Growth Plan site
create or replace function public.in_price_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.in_mgr() or public.in_member()) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'packages', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'tagline', tagline, 'monthly', round(monthly_price * (1 - discount_percent / 100), 2),
        'yearly', round(yearly_price * (1 - discount_percent / 100), 2), 'features', features) order by sort) from public.packages where active), '[]'),
    'modules', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'blurb', blurb, 'monthly', addon_price) order by sort) from public.modules where active and not coalesce(core, false) and coalesce(addon_price, 0) > 0), '[]'),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'blurb', description, 'price', price, 'billing', billing) order by sort) from public.products where active), '[]'),
    'gst', coalesce((select (value->>'rate')::numeric from public.settings where key = 'gst'), 0),
    'agency', (select value from public.settings where key = 'agency'));
end $$;

create or replace function public.in_coupon(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c public.promo_codes;
begin
  if not (public.in_mgr() or public.in_member()) then raise exception 'Not allowed'; end if;
  select * into c from public.promo_codes where upper(code) = upper(trim(p_code)) and active
     and (valid_until is null or valid_until >= public.in_today()) and (max_uses is null or used < max_uses);
  if c.id is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'code', c.code, 'type', c.type, 'value', c.value, 'package_ids', c.package_ids, 'valid_until', c.valid_until);
end $$;

-- save a quotation; every price is looked up again here so the quote always matches the live price list
create or replace function public.in_quote_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); c public.in_clients; l jsonb; out jsonb := '[]'; sub numeric := 0; disc numeric := 0; disc_base numeric := 0;
  nm text; pr numeric; per text; qty int; cp jsonb; gst numeric; tot numeric; q public.in_quotes; pkg uuid;
begin
  if me is null and not mgr then raise exception 'Not allowed'; end if;
  if nullif(p->>'client_id', '') is not null then
    select * into c from public.in_clients where id = (p->>'client_id')::uuid;
    if c.id is null or (not mgr and c.person_id is distinct from me) then raise exception 'Not allowed'; end if;
  end if;
  if nullif(p->>'coupon', '') is not null then cp := public.in_coupon(p->>'coupon'); if not (cp->>'ok')::boolean then raise exception 'This coupon is not valid'; end if; end if;
  for l in select * from jsonb_array_elements(coalesce(p->'lines', '[]')) loop
    qty := greatest(1, least(100, coalesce((l->>'qty')::int, 1))); nm := null; pr := null; pkg := null;
    if l->>'kind' = 'package' then
      select name, case when l->>'billing' = 'yearly' then round(yearly_price * (1 - discount_percent / 100), 2) else round(monthly_price * (1 - discount_percent / 100), 2) end, id
        into nm, pr, pkg from public.packages where id = (l->>'id')::uuid and active;
      per := case when l->>'billing' = 'yearly' then 'per year' else 'per month' end;
    elsif l->>'kind' = 'module' then
      select name, addon_price * case when l->>'billing' = 'yearly' then 10 else 1 end into nm, pr from public.modules where id = (l->>'id')::uuid and active;
      per := case when l->>'billing' = 'yearly' then 'per year' else 'per month' end;
    elsif l->>'kind' = 'product' then
      select name, price, case when billing = 'monthly' then 'per month' else 'one time' end into nm, pr, per from public.products where id = (l->>'id')::uuid and active;
    end if;
    if nm is null then raise exception 'A selected service is no longer on the price list. Refresh and try again.'; end if;
    out := out || jsonb_build_object('kind', l->>'kind', 'id', l->>'id', 'name', nm, 'per', per, 'price', pr, 'qty', qty, 'amount', pr * qty);
    sub := sub + pr * qty;
    if cp is not null and (l->>'kind' <> 'package' or cp->'package_ids' = 'null'::jsonb or pkg::text in (select jsonb_array_elements_text(cp->'package_ids'))) then disc_base := disc_base + pr * qty; end if;
  end loop;
  if jsonb_array_length(out) = 0 then raise exception 'Choose at least one service'; end if;
  if cp is not null then disc := least(disc_base, case when cp->>'type' = 'percent' then round(disc_base * (cp->>'value')::numeric / 100, 2) else (cp->>'value')::numeric end); end if;
  gst := round((sub - disc) * coalesce((select (value->>'rate')::numeric from public.settings where key = 'gst'), 0), 2);
  tot := round(sub - disc + gst);
  insert into public.in_quotes (client_id, to_name, lines, coupon, subtotal, discount, gst, total, valid_till, note, by_person)
  values (c.id, coalesce(nullif(trim(p->>'to_name'), ''), c.name, ''), out, coalesce(cp->>'code', ''), sub, disc, gst, tot,
          coalesce(nullif(p->>'valid_till', '')::date, public.in_today() + 15), left(coalesce(p->>'note', ''), 1000), me)
  returning * into q;
  if c.id is not null and c.status in ('validated','demo_booked','free_trial','followed_up') then
    update public.in_clients set status = 'quotation', status_at = now() where id = c.id;
    insert into public.in_client_log (client_id, status, note, by_person) values (c.id, 'quotation', 'Quotation #' || q.no || ' · ₹' || q.total, me);
  end if;
  return to_jsonb(q);
end $$;

-- ================================================================ calendar: change a meeting time (guest is asked on WhatsApp)
create or replace function public.in_meeting_change(p_meeting uuid, p_new timestamptz, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.in_meetings; s public.in_settings;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the change'; end if;
  if p_new < now() then raise exception 'Choose a time in the future'; end if;
  select * into s from public.in_settings where id = 1;
  update public.in_meetings set new_starts_at = p_new, change_reason = left(trim(p_reason), 300), status = case when with_phone <> '' then 'change_requested' else 'scheduled' end,
    starts_at = case when with_phone = '' then p_new else starts_at end, rem_guest_at = case when with_phone = '' then null else rem_guest_at end,
    rem_owner_at = case when with_phone = '' then null else rem_owner_at end
   where id = p_meeting returning * into m;
  if m.id is null then raise exception 'Meeting not found'; end if;
  if m.with_phone <> '' then
    perform public.in_wa('in_meeting_change', m.with_phone, array[public.in_first(m.with_name), s.admin_name, public.in_when(m.starts_at), public.in_when(p_new), m.change_reason],
      array['mtg_ok:' || m.id, 'mtg_alt:' || m.id], m.id);
  end if;
  return to_jsonb(m);
end $$;

-- Kunal is running late: tell the guest (approved template, from Branditude's number)
alter table public.in_meetings add column if not exists late_min int;
alter table public.in_meetings add column if not exists late_sent_at timestamptz;
create or replace function public.in_meeting_late(p_meeting uuid, p_minutes int, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.in_meetings; s public.in_settings;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  if coalesce(p_minutes, 0) not between 1 and 300 then raise exception 'Say how many minutes late (1 to 300)'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a short reason'; end if;
  select * into s from public.in_settings where id = 1;
  update public.in_meetings set late_min = p_minutes, late_sent_at = now() where id = p_meeting returning * into m;
  if m.id is null then raise exception 'Meeting not found'; end if;
  if public.in_phone(m.with_phone) = '' then raise exception 'This meeting has no WhatsApp number for the guest'; end if;
  perform public.in_wa('in_meeting_late', m.with_phone, array[public.in_first(m.with_name), s.admin_name, p_minutes::text, left(trim(p_reason), 200)], '{}', m.id);
  return to_jsonb(m);
end $$;

-- a WhatsApp button or text from a meeting guest / the owner (called by the wa-webhook function with the service key)
create or replace function public.in_wa_inbound(p_from text, p_payload text, p_text text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.in_meetings; s public.in_settings; act text; mid uuid; ph text := public.in_phone(p_from);
begin
  select * into s from public.in_settings where id = 1;
  if coalesce(p_payload, '') ~ '^mtg_[a-z]+:[0-9a-f-]{36}$' then
    act := split_part(p_payload, ':', 1); mid := split_part(p_payload, ':', 2)::uuid;
    select * into m from public.in_meetings where id = mid;
    if m.id is null then return jsonb_build_object('reply', 'This meeting is no longer on the calendar.'); end if;
    if act in ('mtg_keep', 'mtg_move') then
      if ph <> s.admin_phone then return null; end if;
      if act = 'mtg_keep' then return jsonb_build_object('reply', '👍 Noted. Your meeting with ' || m.with_name || ' stays at ' || public.in_when(m.starts_at) || '.'); end if;
      return jsonb_build_object('reply', 'To move the meeting with ' || m.with_name || ', open https://interns.branditudeglobal.com/#calendar and tap "Change time" on it. Choose the new time and the reason; we''ll ask ' || public.in_first(m.with_name) || ' to approve it here on WhatsApp.');
    end if;
    if ph <> public.in_phone(m.with_phone) then return null; end if;
    if act = 'mtg_ok' and m.status = 'change_requested' and m.new_starts_at is not null then
      update public.in_meetings set starts_at = new_starts_at, new_starts_at = null, status = 'scheduled', rem_guest_at = null, rem_owner_at = null where id = mid returning * into m;
      perform public.in_wa('in_meeting_update', s.admin_phone, array[public.in_first(s.admin_name), m.with_name, 'accepted the new time ' || public.in_when(m.starts_at)], '{}', m.id);
      return jsonb_build_object('reply', 'Thank you! Your meeting with ' || s.admin_name || ' is confirmed for ' || public.in_when(m.starts_at) || '.');
    end if;
    if act = 'mtg_alt' and m.status in ('change_requested', 'guest_suggesting', 'guest_suggested') then
      update public.in_meetings set status = 'guest_suggesting' where id = mid;
      return jsonb_build_object('reply', 'No problem. Please type a day and time that works for you, and we''ll pass it on to ' || public.in_first(s.admin_name) || '.');
    end if;
    return jsonb_build_object('reply', 'Thank you. This change has already been handled.');
  end if;
  -- free text from a guest who was asked for another time
  select * into m from public.in_meetings where public.in_phone(with_phone) = ph and status = 'guest_suggesting' order by created_at desc limit 1;
  if m.id is not null and coalesce(trim(p_text), '') <> '' then
    update public.in_meetings set guest_reply = left(trim(p_text), 500), status = 'guest_suggested' where id = m.id;
    perform public.in_wa('in_meeting_update', s.admin_phone, array[public.in_first(s.admin_name), m.with_name, 'suggested another time: ' || left(trim(p_text), 300)], '{}', m.id);
    return jsonb_build_object('reply', 'Thank you! We''ve passed your suggestion to ' || public.in_first(s.admin_name) || '. You''ll get a confirmation here.');
  end if;
  return null;
end $$;
revoke execute on function public.in_wa_inbound(text, text, text) from public, anon, authenticated;

-- ================================================================ scheduled WhatsApp (every 5 minutes): reminders, daily summary, meetings
create or replace function public.in_wa_tick() returns setof public.in_wa_queue
language plpgsql security definer set search_path = public as $$
declare s public.in_settings; now_ist timestamp := now() at time zone 'Asia/Kolkata'; d date := public.in_today(); r record; sm jsonb; att text; cl text;
begin
  select * into s from public.in_settings where id = 1;
  -- one day before the deadline (from 10 am)
  if now_ist::time >= '10:00' then
    for r in select t.id, t.title, t.due_date, t.status, p.name, p.phone from public.in_tasks t join public.in_people p on p.id = t.person_id
              where t.status <> 'done' and t.due_date = d + 1 and t.reminded_on is null and p.status = 'active' loop
      perform public.in_wa('in_task_due', r.phone, array[public.in_first(r.name), r.title, to_char(r.due_date, 'DD Mon YYYY'),
        case r.status when 'todo' then 'Not started' when 'doing' then 'In progress' when 'review' then 'Submitted for review' else r.status end]);
      update public.in_tasks set reminded_on = d where id = r.id;
    end loop;
  end if;
  -- end-of-day summary to the admin (Mon–Sat)
  if extract(dow from d)::int = any (s.workdays) and now_ist::time >= s.summary_time and s.summary_sent_on is distinct from d then
    with t as (select x.*, case when x.status = 'done' then 'c' when x.due_date < d then 'o' when x.status in ('doing','review') then 'i' else 'p' end k from public.in_tasks x where x.parent_id is null)
    select jsonb_build_object('total', count(*), 'c', count(*) filter (where k = 'c'), 'i', count(*) filter (where k = 'i'), 'p', count(*) filter (where k = 'p'), 'o', count(*) filter (where k = 'o')) into sm from t;
    select (select count(*) from public.in_attendance a where a.day = d and a.check_in is not null) || ' of ' || (select count(*) from public.in_people where status = 'active' and role = 'intern')
           || ' checked in, ' || (select count(*) from public.in_attendance a where a.day = d and a.late) || ' late' into att;
    select (select count(*) from public.in_clients where (created_at at time zone 'Asia/Kolkata')::date = d) || ' new, '
           || (select count(*) from public.in_clients where (continued_at at time zone 'Asia/Kolkata')::date = d) || ' continued today' into cl;
    perform public.in_wa('in_daily_summary', s.admin_phone, array[public.in_first(s.admin_name), to_char(d, 'Dy DD Mon'),
      sm->>'total', sm->>'c', sm->>'i', sm->>'p', sm->>'o', att, cl]);
    update public.in_settings set summary_sent_on = d where id = 1;
  end if;
  -- meetings: the guest 2 hours before, the owner 2.5 hours before (with Keep / Change buttons)
  for r in select * from public.in_meetings where status = 'scheduled' and starts_at > now() and starts_at <= now() + interval '150 minutes' and rem_owner_at is null loop
    perform public.in_wa('in_meeting_owner', s.admin_phone, array[public.in_first(s.admin_name), coalesce(nullif(r.with_name, ''), 'your guest'), public.in_when(r.starts_at),
      coalesce(nullif(r.place, ''), 'place not set'), r.title], array['mtg_keep:' || r.id, 'mtg_move:' || r.id], r.id);
    update public.in_meetings set rem_owner_at = now() where id = r.id;
  end loop;
  for r in select * from public.in_meetings where status = 'scheduled' and with_phone <> '' and starts_at > now() and starts_at <= now() + interval '120 minutes' and rem_guest_at is null loop
    perform public.in_wa('in_meeting_guest', r.with_phone, array[public.in_first(r.with_name), s.admin_name, to_char(r.starts_at at time zone 'Asia/Kolkata', 'HH12:MI AM'),
      coalesce(nullif(r.place, ''), 'as discussed')], '{}', r.id);
    update public.in_meetings set rem_guest_at = now() where id = r.id;
  end loop;
  -- hand the due messages to the sender
  return query update public.in_wa_queue set status = 'sending', tries = tries + 1
    where id in (select id from public.in_wa_queue where status = 'queued' and send_after <= now() order by id limit 50 for update skip locked) returning *;
end $$;
revoke execute on function public.in_wa_tick() from public, anon, authenticated;

create or replace function public.in_wa_done(p_id bigint, p_status text, p_error text default '') returns void
language sql security definer set search_path = public as $$
  update public.in_wa_queue set
    status = case when p_status = 'waiting' then case when created_at < now() - interval '3 days' then 'failed' else 'queued' end else p_status end,
    send_after = case when p_status = 'waiting' then now() + interval '30 minutes' else send_after end,
    error = left(coalesce(p_error, ''), 500), sent_at = case when p_status = 'sent' then now() else sent_at end
  where id = p_id
$$;
revoke execute on function public.in_wa_done(bigint, text, text) from public, anon, authenticated;

-- ================================================================ WhatsApp templates (utility; submitted to Meta from the in-notify function)
insert into public.wa_templates (name, language, category, title, body_preview, params, sample, credits_per_message, active, status, buttons)
select v.* from (values
  ('in_task_assigned', 'en', 'utility', 'Intern: task assigned',
   E'Hi {{1}}, a new task has been assigned to you on the Branditude intern portal.\n\nTask: {{2}}\nStart: {{3}}\nDeadline: {{4}}\n\nPlease open the portal to see the full details: https://interns.branditudeglobal.com',
   array['Task','Start date','Deadline'], array['Rahul','Make 3 Instagram posts for Dripin','19 Dec 2026','21 Dec 2026'], 1, false, 'pending', '{}'::text[]),
  ('in_task_due', 'en', 'utility', 'Intern: deadline tomorrow',
   E'Hi {{1}}, this is a reminder that your task "{{2}}" is due tomorrow ({{3}}).\n\nCurrent status: {{4}}\n\nPlease update it on the intern portal: https://interns.branditudeglobal.com',
   array['Task','Deadline','Status'], array['Rahul','Make 3 Instagram posts for Dripin','21 Dec 2026','In progress'], 1, false, 'pending', '{}'::text[]),
  ('in_daily_summary', 'en', 'utility', 'Admin: daily intern summary',
   E'Hi {{1}}, here is the intern summary for {{2}}.\n\nTasks: {{3}} total\nCompleted: {{4}}\nIn progress: {{5}}\nPending: {{6}}\nOverdue: {{7}}\n\nAttendance: {{8}}\nClients: {{9}}\n\nFull details: https://interns.branditudeglobal.com',
   array['Date','Total tasks','Completed','In progress','Pending','Overdue','Attendance','Clients'],
   array['Kunal','Sat 19 Dec','42','18','12','9','3','13 of 14 checked in, 2 late','4 new, 1 continued today'], 1, false, 'pending', '{}'::text[]),
  ('in_client_won', 'en', 'utility', 'Admin: client continued',
   E'Hi {{1}}, good news! {{2}} has decided to continue with Branditude.\n\nHandled by: {{3}}\nClient phone: {{4}}\nDate: {{5}}\n\nSee all clients on the intern portal: https://interns.branditudeglobal.com',
   array['Client','Intern','Client phone','Date'], array['Kunal','Dripin Cafe','Sarthak Dubey','9876543210','19 Dec 2026'], 1, false, 'pending', '{}'::text[]),
  ('in_meeting_guest', 'en', 'utility', 'Meeting reminder to the guest',
   E'Hello {{1}}, this is a gentle reminder that you have a meeting with {{2}} from Branditude Global today at {{3}}.\n\nPlace: {{4}}\n\nWe look forward to seeing you on time. Thank you!',
   array['Host','Time','Place'], array['Mr. Sharma','Kunal Ahuja','4:30 PM','Branditude office, Khamla, Nagpur'], 1, false, 'pending', '{}'::text[]),
  ('in_meeting_owner', 'en', 'utility', 'Meeting reminder to Kunal',
   E'Hi {{1}}, reminder: you have a meeting with {{2}} at {{3}}.\n\nPlace: {{4}}\nTopic: {{5}}\n\nTap a button if you want to keep or change the time.',
   array['Guest','Time','Place','Topic'], array['Kunal','Mr. Sharma','Sat 19 Dec, 04:30 PM','Branditude office','Website proposal'], 1, false, 'pending', array['Keep time','Change time']),
  ('in_meeting_change', 'en', 'utility', 'Meeting time change request to the guest',
   E'Hello {{1}}, {{2}} from Branditude Global has requested to move your meeting from {{3}} to {{4}}.\n\nReason: {{5}}\n\nPlease let us know if the new time works for you.',
   array['Host','Old time','New time','Reason'], array['Mr. Sharma','Kunal Ahuja','Sat 19 Dec, 04:30 PM','Sat 19 Dec, 06:00 PM','A client call ran late'], 1, false, 'pending', array['Accept new time','Suggest another time']),
  ('in_meeting_late', 'en', 'utility', 'Running late message to the guest',
   E'Hello {{1}}, this is {{2}} from Branditude Global. I am running about {{3}} minutes late for our meeting because {{4}}.\n\nSorry for the delay. I will try to reach as soon as possible. Thank you for your patience.',
   array['Host','Minutes late','Reason'], array['Mr. Sharma','Kunal Ahuja','15','of heavy traffic on Wardha Road'], 1, false, 'pending', '{}'::text[]),
  ('in_meeting_update', 'en', 'utility', 'Meeting update to Kunal',
   E'Hi {{1}}, an update about your meeting with {{2}}: they {{3}}.\n\nYou can see the meeting on the Branditude portal: https://interns.branditudeglobal.com',
   array['Guest','Update'], array['Kunal','Mr. Sharma','accepted the new time Sat 19 Dec, 06:00 PM'], 1, false, 'pending', '{}'::text[])
) as v(name, language, category, title, body_preview, params, sample, credits_per_message, active, status, buttons)
where not exists (select 1 from public.wa_templates t where t.name = v.name and t.business_id is null);

-- ================================================================ grants
do $$ declare f text; begin
  foreach f in array array['in_rules()', 'in_link_business(uuid)', 'in_rules_save(jsonb)', 'in_check(text,text,float8,float8)', 'in_task_create(uuid[],jsonb)', 'in_task_summary()',
                           'in_client_save(jsonb)', 'in_client_followup(uuid,text)', 'in_client_board(date)', 'in_price_list()', 'in_coupon(text)', 'in_quote_save(jsonb)',
                           'in_meeting_change(uuid,timestamptz,text)', 'in_meeting_late(uuid,int,text)', 'in_late_min(uuid,timestamptz)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- every 5 minutes: the in-notify function sends what's due (Supabase only)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'in-notify-5min';
    perform cron.schedule('in-notify-5min', '*/5 * * * *', $c$
      select net.http_post(url := 'https://dumninwceiqvevndpupc.supabase.co/functions/v1/in-notify',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.internal_secrets where key = 'cron_secret')),
        body := '{"action":"cron"}'::jsonb) $c$);
  end if;
end $$;

-- Meta does not allow a variable at the end: keep the client-continued text in step on databases that already have the row
update public.wa_templates set body_preview = E'Hi {{1}}, good news! {{2}} has decided to continue with Branditude.\n\nHandled by: {{3}}\nClient phone: {{4}}\nDate: {{5}}\n\nSee all clients on the intern portal: https://interns.branditudeglobal.com',
  status = case when status = 'rejected' then 'pending' else status end, reject_reason = null
 where name = 'in_client_won' and business_id is null and body_preview not like '%See all clients%';
