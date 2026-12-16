-- Branditude intern work portal (interns.branditudeglobal.com, also scale.branditudeglobal.com/interns)
-- Interns: own login, check in / out (attendance), tasks for everyone (anyone can send a task to anyone, by typing or voice,
-- with photos and a voice note), daily report, points leaderboard, and an internship report to download for college.
-- Managers: Branditude team logins (is_staff) and anyone added as a mentor. They add interns, assign and review tasks,
-- see attendance and reports. An intern is matched to their login by email the first time they sign in.

create table if not exists public.in_people (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid unique references auth.users(id) on delete set null,
  email       text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name        text not null check (length(trim(name)) between 1 and 80),
  phone       text not null default '',
  role        text not null default 'intern' check (role in ('intern', 'mentor')),
  team        text not null default '',          -- Design, Video, Marketing, Sales, Tech…
  college     text not null default '',
  start_date  date not null default current_date,
  end_date    date,
  stipend     numeric(12,2) not null default 0 check (stipend >= 0),
  mentor_name text not null default '',            -- printed on the college report
  status      text not null default 'active' check (status in ('active', 'completed', 'left')),
  created_at  timestamptz not null default now()
);
create unique index if not exists in_people_email on public.in_people (lower(email));

create table if not exists public.in_tasks (
  id           uuid primary key default gen_random_uuid(),
  person_id    uuid not null references public.in_people(id) on delete cascade,
  title        text not null check (length(trim(title)) between 1 and 160),
  details      text not null default '' check (length(details) <= 4000),
  due_date     date,
  priority     text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  status       text not null default 'todo' check (status in ('todo', 'doing', 'review', 'done')),
  points       int not null default 10 check (points between 0 and 1000),
  awarded      int not null default 0,
  link         text not null default '' check (length(link) <= 1000),   -- the intern's submission (Drive / Canva / Figma link)
  note         text not null default '' check (length(note) <= 2000),
  feedback     text not null default '' check (length(feedback) <= 2000),
  submitted_at timestamptz,
  reviewed_at  timestamptz,
  files        jsonb not null default '[]' check (jsonb_typeof(files) = 'array'),   -- [{kind: photo|voice, path, name}] in storage bucket "interns"
  from_person  uuid references public.in_people(id) on delete set null,          -- who sent it (null = a Branditude team login)
  created_by   uuid references auth.users(id) default auth.uid(),
  created_at   timestamptz not null default now()
);
create index if not exists in_tasks_person on public.in_tasks (person_id, status);

create table if not exists public.in_attendance (
  person_id  uuid not null references public.in_people(id) on delete cascade,
  day        date not null,
  check_in   timestamptz,
  check_out  timestamptz,
  mode       text not null default 'office' check (mode in ('office', 'remote')),
  note       text not null default '',
  primary key (person_id, day)
);

create table if not exists public.in_reports (
  id         uuid primary key default gen_random_uuid(),
  person_id  uuid not null references public.in_people(id) on delete cascade,
  day        date not null default (now() at time zone 'Asia/Kolkata')::date,
  done       text not null check (length(trim(done)) between 1 and 3000),
  next       text not null default '' check (length(next) <= 2000),
  blockers   text not null default '' check (length(blockers) <= 2000),
  hours      numeric(4,1) check (hours between 0 and 16),
  comment    text not null default '' check (length(comment) <= 1000),   -- mentor's reply
  created_at timestamptz not null default now(),
  unique (person_id, day)
);

-- ---------------------------------------------------------------- helpers
create or replace function public.in_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- my intern / mentor row (links it to my login by email the first time)
create or replace function public.in_my_id() returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid; em text;
begin
  if auth.uid() is null then return null; end if;
  select id into v from public.in_people where user_id = auth.uid() and status = 'active';
  if v is not null then return v; end if;
  select lower(email) into em from auth.users where id = auth.uid();
  update public.in_people set user_id = auth.uid() where lower(email) = em and user_id is null and status = 'active' returning id into v;
  return v;
end $$;

create or replace function public.in_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.in_people where user_id = auth.uid() and status = 'active')
$$;

create or replace function public.in_mgr() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_staff() or exists (select 1 from public.in_people where user_id = auth.uid() and role = 'mentor' and status = 'active')
$$;

-- ---------------------------------------------------------------- row security
alter table public.in_people enable row level security;
alter table public.in_tasks enable row level security;
alter table public.in_attendance enable row level security;
alter table public.in_reports enable row level security;
do $$ declare t text; begin
  foreach t in array array['in_people', 'in_tasks', 'in_attendance', 'in_reports'] loop
    execute format('drop policy if exists in_read on public.%I', t);
    execute format('drop policy if exists in_mgr_write on public.%I', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
-- interns see everyone's name/team (leaderboard) but only their own tasks, attendance and reports
create policy in_read on public.in_people for select using (public.in_mgr() or user_id = auth.uid());
create policy in_mgr_write on public.in_people for all using (public.in_mgr()) with check (public.in_mgr());
create policy in_read on public.in_tasks for select using (public.in_mgr() or created_by = auth.uid() or person_id in (select id from public.in_people where user_id = auth.uid()));
create policy in_mgr_write on public.in_tasks for all using (public.in_mgr()) with check (public.in_mgr());
create policy in_read on public.in_attendance for select using (public.in_mgr() or person_id in (select id from public.in_people where user_id = auth.uid()));
create policy in_mgr_write on public.in_attendance for all using (public.in_mgr()) with check (public.in_mgr());
create policy in_read on public.in_reports for select using (public.in_mgr() or person_id in (select id from public.in_people where user_id = auth.uid()));
create policy in_mgr_write on public.in_reports for update using (public.in_mgr()) with check (public.in_mgr());
grant select, insert, update, delete on public.in_people, public.in_tasks, public.in_attendance to authenticated;
grant select, update on public.in_reports to authenticated;
-- interns read only their own row (stipend, phone of others stay private); names for everyone come from in_people_public()

-- people list without private fields, for interns (leaderboard, names)
create or replace function public.in_people_public() returns table (id uuid, name text, team text, role text)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.team, p.role from public.in_people p
   where p.status = 'active' and (public.in_mgr() or exists (select 1 from public.in_people me where me.user_id = auth.uid() and me.status = 'active'))
   order by p.name
$$;

-- ---------------------------------------------------------------- intern actions
create or replace function public.in_me() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := public.in_my_id(); p public.in_people;
begin
  select * into p from public.in_people where id = v;
  return jsonb_build_object('person', case when v is null then null else to_jsonb(p) end, 'manager', public.in_mgr(),
    'email', (select email from auth.users where id = auth.uid()),
    'today', (select to_jsonb(a) from public.in_attendance a where a.person_id = v and a.day = public.in_today()),
    'report', (select to_jsonb(r) from public.in_reports r where r.person_id = v and r.day = public.in_today()));
end $$;

-- first tap = check in, second = check out (IST day)
create or replace function public.in_check(p_mode text default 'office', p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := public.in_my_id(); a public.in_attendance;
begin
  if v is null then raise exception 'You are not on the intern list. Ask your mentor to add your email.'; end if;
  select * into a from public.in_attendance where person_id = v and day = public.in_today() for update;
  if a.person_id is null then
    insert into public.in_attendance (person_id, day, check_in, mode, note) values (v, public.in_today(), now(), coalesce(nullif(p_mode, ''), 'office'), left(coalesce(p_note, ''), 300)) returning * into a;
  elsif a.check_out is null then
    if now() - a.check_in < interval '1 minute' then raise exception 'You just checked in'; end if;
    update public.in_attendance set check_out = now(), note = case when coalesce(p_note, '') <> '' then left(p_note, 300) else note end where person_id = v and day = a.day returning * into a;
  else
    raise exception 'You have already checked out today';
  end if;
  return to_jsonb(a);
end $$;

create or replace function public.in_report_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := public.in_my_id(); r public.in_reports;
begin
  if v is null then raise exception 'You are not on the intern list'; end if;
  if coalesce(trim(p->>'done'), '') = '' then raise exception 'Write what you did today'; end if;
  insert into public.in_reports (person_id, day, done, next, blockers, hours)
  values (v, public.in_today(), trim(p->>'done'), coalesce(p->>'next', ''), coalesce(p->>'blockers', ''), nullif(p->>'hours', '')::numeric)
  on conflict (person_id, day) do update set done = excluded.done, next = excluded.next, blockers = excluded.blockers, hours = excluded.hours
  returning * into r;
  return to_jsonb(r);
end $$;

-- intern moves own task: todo ↔ doing, or submits for review with a link / note
create or replace function public.in_task_move(p_task uuid, p_status text, p_link text default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := public.in_my_id(); t public.in_tasks;
begin
  select * into t from public.in_tasks where id = p_task for update;
  if t.id is null or (t.person_id is distinct from v and not public.in_mgr()) then raise exception 'Not allowed'; end if;
  if t.status = 'done' then raise exception 'This task is already approved'; end if;
  if p_status not in ('todo', 'doing', 'review') then raise exception 'Not allowed'; end if;
  if p_status = 'review' and coalesce(nullif(trim(p_link), ''), nullif(trim(p_note), ''), nullif(t.link, '')) is null then raise exception 'Add a link or a note about your work'; end if;
  update public.in_tasks set status = p_status, link = coalesce(nullif(trim(p_link), ''), link), note = coalesce(p_note, note),
         submitted_at = case when p_status = 'review' then now() else submitted_at end
   where id = p_task returning * into t;
  return to_jsonb(t);
end $$;

-- mentor approves (points) or sends back with feedback
create or replace function public.in_task_review(p_task uuid, p_ok boolean, p_feedback text default '', p_points int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.in_tasks;
begin
  select * into t from public.in_tasks where id = p_task;
  if t.id is null then raise exception 'Task not found'; end if;
  if not public.in_mgr() and t.created_by is distinct from auth.uid() then raise exception 'Only the person who sent the task or a mentor can approve it'; end if;
  if not public.in_mgr() then p_points := least(coalesce(p_points, t.points), t.points); end if;   -- senders can't raise points
  update public.in_tasks set status = case when p_ok then 'done' else 'doing' end, feedback = left(coalesce(p_feedback, ''), 2000),
         awarded = case when p_ok then least(1000, greatest(0, coalesce(p_points, points))) else 0 end, reviewed_at = now()
   where id = p_task returning * into t;
  if t.id is null then raise exception 'Task not found'; end if;
  return to_jsonb(t);
end $$;

-- points table for a month (approved task points + 2 per day present + 1 per daily report)
create or replace function public.in_leaderboard(p_month date default null) returns table (person_id uuid, name text, team text, points int, tasks_done int, days int, reports int)
language sql stable security definer set search_path = public as $$
  with m as (select date_trunc('month', coalesce(p_month, public.in_today()))::date s),
  pp as (select p.* from public.in_people p where p.status = 'active' and p.role = 'intern')
  select pp.id, pp.name, pp.team,
    (coalesce((select sum(t.awarded) from public.in_tasks t, m where t.person_id = pp.id and t.status = 'done' and t.reviewed_at >= m.s and t.reviewed_at < m.s + interval '1 month'), 0)
     + 2 * (select count(*) from public.in_attendance a, m where a.person_id = pp.id and a.day >= m.s and a.day < m.s + interval '1 month' and a.check_in is not null)
     + (select count(*) from public.in_reports r, m where r.person_id = pp.id and r.day >= m.s and r.day < m.s + interval '1 month'))::int,
    (select count(*) from public.in_tasks t, m where t.person_id = pp.id and t.status = 'done' and t.reviewed_at >= m.s and t.reviewed_at < m.s + interval '1 month')::int,
    (select count(*) from public.in_attendance a, m where a.person_id = pp.id and a.day >= m.s and a.day < m.s + interval '1 month' and a.check_in is not null)::int,
    (select count(*) from public.in_reports r, m where r.person_id = pp.id and r.day >= m.s and r.day < m.s + interval '1 month')::int
  from pp where public.in_mgr() or exists (select 1 from public.in_people me where me.user_id = auth.uid() and me.status = 'active')
  order by 4 desc, 2
$$;

-- send a task to one or more people (anyone in the portal can; only mentors can give points)
create or replace function public.in_task_create(p_people uuid[], p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x uuid; n int := 0; me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); f jsonb := coalesce(p->'files', '[]');
begin
  if me is null and not mgr then raise exception 'You are not on the intern list'; end if;
  if coalesce(trim(p->>'title'), '') = '' then raise exception 'Say or type what the task is'; end if;
  if jsonb_typeof(f) <> 'array' or jsonb_array_length(f) > 10 then raise exception 'Up to 10 photos or voice notes'; end if;
  if exists (select 1 from jsonb_array_elements(f) e where e->>'kind' not in ('photo', 'voice') or (e->>'path') not like auth.uid()::text || '/%') then raise exception 'Bad attachment'; end if;
  foreach x in array coalesce(p_people, '{}') loop
    if not exists (select 1 from public.in_people where id = x and status = 'active') then raise exception 'Person not found'; end if;
    insert into public.in_tasks (person_id, title, details, due_date, priority, points, files, from_person)
    values (x, left(trim(p->>'title'), 160), coalesce(p->>'details', ''), nullif(p->>'due_date', '')::date, coalesce(nullif(p->>'priority', ''), 'normal'),
            case when mgr then coalesce(nullif(p->>'points', '')::int, 10) else 0 end, f, me);
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Choose who the task is for'; end if;
  return n;
end $$;

do $$ declare f text; begin
  foreach f in array array['in_my_id()', 'in_mgr()', 'in_member()', 'in_people_public()', 'in_me()', 'in_check(text,text)', 'in_report_save(jsonb)', 'in_task_move(uuid,text,text,text)',
                           'in_task_review(uuid,boolean,text,int)', 'in_leaderboard(date)', 'in_task_create(uuid[],jsonb)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------- photos & voice notes (private bucket "interns", files at <user id>/<file>)
do $$ begin
  if to_regclass('storage.buckets') is null then return; end if;   -- local tests have no storage schema
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('interns', 'interns', false, 10485760, array['image/jpeg','image/png','image/webp','audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/aac'])
  on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = excluded.allowed_mime_types;
  drop policy if exists interns_read on storage.objects;
  create policy interns_read on storage.objects for select to authenticated
    using (bucket_id = 'interns' and (public.in_mgr() or public.in_member()));
  drop policy if exists interns_insert on storage.objects;
  create policy interns_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'interns' and (storage.foldername(name))[1] = auth.uid()::text and (public.in_mgr() or public.in_member()));
  drop policy if exists interns_delete on storage.objects;
  create policy interns_delete on storage.objects for delete to authenticated
    using (bucket_id = 'interns' and ((storage.foldername(name))[1] = auth.uid()::text or public.in_mgr()));
end $$;
