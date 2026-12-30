-- =====================================================================================================
-- Intern portal: weekly one-to-one meets with Kunal (30 to 60 min, office hours only, from 1 Jan 2027).
--
--  * A meet is a normal row in in_meetings with person_id set, so it shows in the admin's calendar and dashboard.
--  * The admin sets the days and hours (in_meet_settings.windows). Until that is done nothing is scheduled.
--  * in_meet_plan(week) gives every active intern without a meet that week a free time. With "auto" on, a daily job
--    does it for the next week from Thursday onwards, so interns know well before.
--  * Interns see their meet and can switch it to another free time of the same week (in_meet_mine / in_meet_switch).
--  * A meet never overlaps another open meeting of the admin, and never falls on an intern's approved leave.
--  * No WhatsApp message goes out for these meets (trigger in_meet_quiet keeps the reminder job away from them).
--  Safe to run more than once.
-- =====================================================================================================
alter table public.in_meetings add column if not exists person_id  uuid references public.in_people(id) on delete cascade;
alter table public.in_meetings add column if not exists moved_from timestamptz;                       -- set when the intern switched the time
create index if not exists in_meetings_person on public.in_meetings (person_id, starts_at) where person_id is not null;

create table if not exists public.in_meet_settings (
  id         int primary key default 1 check (id = 1),
  minutes    int not null default 30 check (minutes between 30 and 60),
  place      text not null default '' check (length(place) <= 300),
  windows    jsonb not null default '[]',                                                             -- [{dow: 1, from: "15:00", to: "17:00"}]
  auto       boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.in_meet_settings (id) values (1) on conflict (id) do nothing;
alter table public.in_meet_settings enable row level security;
drop policy if exists in_read on public.in_meet_settings;
create policy in_read on public.in_meet_settings for select using (public.in_mgr());
revoke insert, update, delete on public.in_meet_settings from anon, authenticated;
grant select on public.in_meet_settings to authenticated;

-- one-to-ones never trigger WhatsApp reminders, whoever writes the row
create or replace function public.in_meet_quiet() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.person_id is not null then
    new.with_phone := ''; new.rem_owner_at := coalesce(new.rem_owner_at, now()); new.rem_guest_at := coalesce(new.rem_guest_at, now());
  end if;
  return new;
end $$;
drop trigger if exists in_meet_quiet on public.in_meetings;
create trigger in_meet_quiet before insert or update on public.in_meetings for each row execute function public.in_meet_quiet();

create or replace function public.in_monday(d date) returns date language sql immutable set search_path = public as $$ select d - (extract(isodow from d)::int - 1) $$;

-- the admin's open meeting that overlaps this time (also a new time that a guest was asked to accept)
create or replace function public.in_meet_clash(p_at timestamptz, p_minutes int, p_skip uuid default null) returns public.in_meetings
language sql stable security definer set search_path = public as $$
  select m from public.in_meetings m
   where m.status not in ('cancelled', 'done') and m.id is distinct from p_skip
     and ((m.starts_at < p_at + make_interval(mins => p_minutes) and m.starts_at + make_interval(mins => m.minutes) > p_at)
       or (m.new_starts_at is not null and m.new_starts_at < p_at + make_interval(mins => p_minutes) and m.new_starts_at + make_interval(mins => m.minutes) > p_at))
   order by m.starts_at limit 1
$$;

create or replace function public.in_meet_in_office(p_at timestamptz, p_minutes int) returns boolean
language sql stable security definer set search_path = public as $$
  select extract(dow from l)::int = any (s.workdays) and l::time >= s.shift_start and l + make_interval(mins => p_minutes) <= l::date + s.shift_end
    from public.in_settings s, (select p_at at time zone 'Asia/Kolkata' l) x where s.id = 1
$$;

create or replace function public.in_meet_away(p_person uuid, p_day date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.in_requests where person_id = p_person and kind = 'leave' and status = 'approved' and p_day between day_from and day_to)
      or exists (select 1 from public.in_people where id = p_person and (p_day < start_date or p_day > end_date))
$$;

-- free times for one intern in the week that starts on p_week (a Monday), at least 2 hours from now
create or replace function public.in_meet_free(p_person uuid, p_week date, p_minutes int, p_skip uuid default null) returns setof timestamptz
language sql stable security definer set search_path = public as $$
  select distinct x.at from (
    select (t at time zone 'Asia/Kolkata') at, t::date as day
      from public.in_meet_settings c, jsonb_array_elements(c.windows) w, generate_series(0, 6) i,
           generate_series((p_week + i) + (w->>'from')::time, (p_week + i) + (w->>'to')::time - make_interval(mins => p_minutes), make_interval(mins => p_minutes)) t
     where c.id = 1 and extract(dow from p_week + i)::int = (w->>'dow')::int) x
   where x.at > now() + interval '2 hours' and public.in_meet_in_office(x.at, p_minutes)
     and not public.in_meet_away(p_person, x.day) and (public.in_meet_clash(x.at, p_minutes, p_skip)).id is null
   order by 1
$$;

-- give every active intern without a meet that week a free time: same time as last week when free, else the earliest one
create or replace function public.in_meet_fill(p_week date, p_again boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w date := public.in_monday(p_week); c public.in_meet_settings; p record; at_ timestamptz; prev timestamptz; n int := 0; missed text[] := '{}';
begin
  perform pg_advisory_xact_lock(hashtext('in_meets'));
  select * into c from public.in_meet_settings where id = 1;
  for p in select i.id, i.name, (select count(*) from public.in_meet_free(i.id, w, c.minutes)) free from public.in_people i
            where i.status = 'active' and i.role = 'intern'
              and not exists (select 1 from public.in_meetings m where m.person_id = i.id and (m.status <> 'cancelled' or not p_again)
                                 and public.in_monday((m.starts_at at time zone 'Asia/Kolkata')::date) = w)
            order by free, i.name loop
    select m.starts_at + interval '7 days' into prev from public.in_meetings m where m.person_id = p.id and m.status <> 'cancelled'
       and public.in_monday((m.starts_at at time zone 'Asia/Kolkata')::date) = w - 7 order by m.starts_at limit 1;
    select f into at_ from public.in_meet_free(p.id, w, c.minutes) f order by (f = prev) desc nulls last, f limit 1;
    if at_ is null then missed := missed || p.name; continue; end if;
    insert into public.in_meetings (title, with_name, starts_at, minutes, place, person_id) values ('Weekly meet', p.name, at_, c.minutes, c.place, p.id);
    n := n + 1;
  end loop;
  return jsonb_build_object('booked', n, 'left', to_jsonb(missed));
end $$;

create or replace function public.in_meet_plan(p_week date) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  if (select windows = '[]'::jsonb from public.in_meet_settings where id = 1) then raise exception 'Choose your days and hours first'; end if;
  return public.in_meet_fill(p_week, true);
end $$;

-- daily job: next week, from Thursday, when the admin switched it on. A meet the admin cancelled is not booked again.
create or replace function public.in_meet_auto() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if extract(isodow from public.in_today()) < 4 or not exists (select 1 from public.in_meet_settings where id = 1 and auto and windows <> '[]'::jsonb) then return null; end if;
  return public.in_meet_fill(public.in_monday(public.in_today()) + 7, false);
end $$;

create or replace function public.in_meet_settings_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare w jsonb; s public.in_settings; f time; t time; mins int := (p->>'minutes')::int; c public.in_meet_settings; out_ jsonb := '[]';
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  if mins is null or mins not between 30 and 60 then raise exception 'A meet is 30 to 60 minutes'; end if;
  select * into s from public.in_settings where id = 1;
  for w in select * from jsonb_array_elements(coalesce(p->'windows', '[]')) loop
    if coalesce(w->>'from', '') = '' or coalesce(w->>'to', '') = '' then raise exception 'Fill in both times for every day'; end if;
    f := (w->>'from')::time; t := (w->>'to')::time;
    if not (w->>'dow')::int = any (s.workdays) then raise exception 'One of the days is not a working day'; end if;
    if f < s.shift_start or t > s.shift_end then raise exception 'Keep the meets in office hours, % to %', to_char(s.shift_start, 'FMHH12:MI AM'), to_char(s.shift_end, 'FMHH12:MI AM'); end if;
    if t - f < make_interval(mins => mins) then raise exception 'Each day needs room for at least one meet of % minutes', mins; end if;
    out_ := out_ || jsonb_build_object('dow', (w->>'dow')::int, 'from', to_char(f, 'HH24:MI'), 'to', to_char(t, 'HH24:MI'));
  end loop;
  update public.in_meet_settings set minutes = mins, place = left(trim(coalesce(p->>'place', '')), 300), windows = out_, auto = coalesce((p->>'auto')::boolean, false), updated_at = now()
   where id = 1 returning * into c;
  return to_jsonb(c);
end $$;

-- admin screen: settings, and each active intern with the week's meet
create or replace function public.in_meet_board(p_week date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare w date := public.in_monday(p_week); c public.in_meet_settings;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  select * into c from public.in_meet_settings where id = 1;
  return jsonb_build_object('week', w, 'settings', to_jsonb(c),
    'office', (select jsonb_build_object('from', to_char(shift_start, 'HH24:MI'), 'to', to_char(shift_end, 'HH24:MI'), 'days', to_jsonb(workdays)) from public.in_settings where id = 1),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'meets', (
        select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'starts_at', m.starts_at, 'minutes', m.minutes, 'place', m.place, 'status', m.status, 'moved_from', m.moved_from,
            'clash', case when m.status = 'scheduled' and m.starts_at > now() then (public.in_meet_clash(m.starts_at, m.minutes, m.id)).title end) order by m.starts_at), '[]')
          from public.in_meetings m where m.person_id = p.id and m.status <> 'cancelled' and public.in_monday((m.starts_at at time zone 'Asia/Kolkata')::date) = w)) order by p.name), '[]')
      from public.in_people p where p.status = 'active' and p.role = 'intern'));
end $$;

-- admin books a meet (p_meet null) or moves one, to any office-hours time that is free
create or replace function public.in_meet_set(p_meet uuid, p_person uuid, p_at timestamptz, p_minutes int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.in_meetings; x public.in_meetings; pr public.in_people; c public.in_meet_settings; mins int;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  perform pg_advisory_xact_lock(hashtext('in_meets'));
  select * into c from public.in_meet_settings where id = 1;
  if p_meet is not null then
    select * into m from public.in_meetings where id = p_meet and person_id is not null and status = 'scheduled' for update;
    if m.id is null then raise exception 'Meet not found'; end if;
  end if;
  mins := coalesce(p_minutes, m.minutes, c.minutes);
  if mins not between 30 and 60 then raise exception 'A meet is 30 to 60 minutes'; end if;
  if p_at is null or p_at < now() then raise exception 'Choose a time in the future'; end if;
  if not public.in_meet_in_office(p_at, mins) then raise exception 'Choose a time in office hours'; end if;
  select * into pr from public.in_people where id = coalesce(m.person_id, p_person) and status = 'active';
  if pr.id is null then raise exception 'Intern not found'; end if;
  if public.in_meet_away(pr.id, (p_at at time zone 'Asia/Kolkata')::date) then raise exception '% is away that day', public.in_first(pr.name); end if;
  x := public.in_meet_clash(p_at, mins, p_meet);
  if x.id is not null then raise exception 'You already have "%" at %', case when x.person_id is null then x.title else x.title || ' with ' || x.with_name end, public.in_when(x.starts_at); end if;
  if p_meet is null then
    insert into public.in_meetings (title, with_name, starts_at, minutes, place, person_id) values ('Weekly meet', pr.name, p_at, mins, c.place, pr.id) returning * into m;
  else
    update public.in_meetings set starts_at = p_at, minutes = mins, moved_from = null, new_starts_at = null where id = p_meet returning * into m;
  end if;
  return to_jsonb(m);
end $$;

-- intern: own meets from this week on, each with the other times it can be switched to
create or replace function public.in_meet_mine() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v uuid := public.in_my_id();
begin
  if v is null then return jsonb_build_object('meets', '[]'::jsonb); end if;
  return jsonb_build_object('meets', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'starts_at', m.starts_at, 'minutes', m.minutes, 'place', m.place, 'status', m.status, 'moved', m.moved_from is not null,
      'free', case when m.status = 'scheduled' and m.starts_at > now() then (select coalesce(jsonb_agg(f order by f), '[]')
                 from public.in_meet_free(v, public.in_monday((m.starts_at at time zone 'Asia/Kolkata')::date), m.minutes, m.id) f where f <> m.starts_at) else '[]'::jsonb end) order by m.starts_at), '[]')
    from public.in_meetings m where m.person_id = v and m.status in ('scheduled', 'done') and (m.starts_at at time zone 'Asia/Kolkata')::date >= public.in_monday(public.in_today())));
end $$;

create or replace function public.in_meet_switch(p_meet uuid, p_at timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := public.in_my_id(); m public.in_meetings;
begin
  perform pg_advisory_xact_lock(hashtext('in_meets'));
  select * into m from public.in_meetings where id = p_meet and person_id = v and status = 'scheduled' for update;
  if m.id is null then raise exception 'Meet not found'; end if;
  if m.starts_at <= now() then raise exception 'This meet has already started. Ask Kunal sir for another time.'; end if;
  if not exists (select 1 from public.in_meet_free(v, public.in_monday((m.starts_at at time zone 'Asia/Kolkata')::date), m.minutes, m.id) f where f = p_at) then
    raise exception 'That time is no longer free. Choose another one.'; end if;
  update public.in_meetings set moved_from = starts_at, starts_at = p_at where id = p_meet returning * into m;
  return jsonb_build_object('id', m.id, 'starts_at', m.starts_at);
end $$;

do $$ declare f text; begin
  foreach f in array array['in_meet_plan(date)', 'in_meet_settings_save(jsonb)', 'in_meet_board(date)', 'in_meet_set(uuid,uuid,timestamptz,int)', 'in_meet_mine()', 'in_meet_switch(uuid,timestamptz)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['in_meet_quiet()', 'in_monday(date)', 'in_meet_clash(timestamptz,int,uuid)', 'in_meet_in_office(timestamptz,int)', 'in_meet_away(uuid,date)',
      'in_meet_free(uuid,date,int,uuid)', 'in_meet_fill(date,boolean)', 'in_meet_auto()'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
  end loop;
  -- 10:00 IST every day
  if exists (select 1 from pg_extension where extname = 'pg_cron') then perform cron.schedule('in-meet-auto', '30 4 * * *', 'select public.in_meet_auto()'); end if;
end $$;
