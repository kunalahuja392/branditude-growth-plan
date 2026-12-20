-- Weekly sales challenge: the admin gives chosen interns a target of clients to close (status "Continued") each week (Mon–Sun, IST).
-- Interns see a big live progress bar (this week + today's pace + their 3-week promotion streak) on top of Check in, Tasks and Clients;
-- the admin sees everyone's bar on the dashboard.
create table if not exists public.in_week_targets (
  person_id uuid not null references public.in_people(id) on delete cascade,
  week_start date not null check (extract(isodow from week_start) = 1),   -- a Monday
  clients int not null default 10 check (clients between 1 and 1000),
  created_at timestamptz not null default now(),
  primary key (person_id, week_start)
);
alter table public.in_week_targets enable row level security;
drop policy if exists in_read on public.in_week_targets;
drop policy if exists in_mgr_write on public.in_week_targets;
create policy in_read on public.in_week_targets for select using (public.in_mgr() or person_id = public.in_my_id());
create policy in_mgr_write on public.in_week_targets for all using (public.in_mgr()) with check (public.in_mgr());
grant select, insert, update, delete on public.in_week_targets to authenticated;

-- one person's challenge: this week's target and closes, today's goal (what's left spread over the working days left),
-- clients added to the CRM this week, and every challenge week so far (for the streak)
create or replace function public.in_week_status(p_person uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare pid uuid := coalesce(p_person, public.in_my_id()); d date := public.in_today(); ws date := date_trunc('week', public.in_today())::date;
  tg int; done int; before int; today int; added int; left_days int; wd int[];
begin
  if pid is null or (pid is distinct from public.in_my_id() and not public.in_mgr()) then raise exception 'Not allowed'; end if;
  select clients into tg from public.in_week_targets where person_id = pid and week_start = ws;
  if tg is null then
    return jsonb_build_object('active', false, 'weeks', public.in_week_history(pid));
  end if;
  select coalesce(workdays, '{1,2,3,4,5,6}') into wd from public.in_settings where id = 1;
  wd := coalesce(wd, '{1,2,3,4,5,6}');
  select count(*) filter (where k >= ws), count(*) filter (where k >= ws and k < d), count(*) filter (where k = d)
    into done, before, today
    from (select (continued_at at time zone 'Asia/Kolkata')::date k from public.in_clients
           where person_id = pid and status = 'continued' and continued_at is not null) c where k < ws + 7;
  select count(*) into added from public.in_clients where person_id = pid and (created_at at time zone 'Asia/Kolkata')::date between ws and ws + 6;
  select count(*) into left_days from generate_series(d, ws + 6, interval '1 day') g where extract(dow from g)::int = any (wd);
  return jsonb_build_object('active', true, 'week_start', ws, 'week_end', ws + 6, 'target', tg, 'done', done, 'today_done', today, 'added', added,
    'days_left', left_days,
    'today_goal', case when tg - before <= 0 then 0 when left_days = 0 then tg - before else ceil((tg - before)::numeric / left_days)::int end,
    'weeks', public.in_week_history(pid));
end $$;

-- every challenge week for a person, oldest first: target, closes, hit or not (past weeks only count as missed)
create or replace function public.in_week_history(p_person uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('week_start', t.week_start, 'target', t.clients, 'done', x.n,
           'state', case when x.n >= t.clients then 'hit' when t.week_start + 7 <= public.in_today() then 'missed' when t.week_start > public.in_today() then 'upcoming' else 'live' end)
         order by t.week_start), '[]')
    from public.in_week_targets t
    cross join lateral (select count(*)::int n from public.in_clients c where c.person_id = t.person_id and c.status = 'continued'
                          and (c.continued_at at time zone 'Asia/Kolkata')::date between t.week_start and t.week_start + 6) x
   where t.person_id = p_person and (p_person = public.in_my_id() or public.in_mgr())
$$;
revoke execute on function public.in_week_history(uuid) from public, anon;

-- admin: everyone in this week's challenge
create or replace function public.in_week_board() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  return coalesce((select jsonb_agg(public.in_week_status(t.person_id) || jsonb_build_object('person_id', p.id, 'name', p.name) order by p.name)
    from public.in_week_targets t join public.in_people p on p.id = t.person_id
   where t.week_start = date_trunc('week', public.in_today())::date and p.status = 'active'), '[]');
end $$;
grant execute on function public.in_week_status(uuid), public.in_week_history(uuid), public.in_week_board() to authenticated;
