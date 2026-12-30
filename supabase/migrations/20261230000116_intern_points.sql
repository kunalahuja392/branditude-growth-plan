-- Intern portal: points per task, extra tasks to take up, points ranking and rewards (Kunal, 30 Dec 2026). Counts from 1 Jan 2027.
--  * A regular task is worth 1 point. Extra tasks (early, late, far, client recordings, shoots…) are worth what the admin sets.
--  * in_tasks.worth = points under this scheme; null = regular. The older in_tasks.points / awarded values stay on record and are not changed.
--  * Points are earned when the work is approved on or after in_settings.points_from. Before that day approvals work as they did.
--  * Extra tasks are offered to everyone, a group or chosen interns, and become a task only when the intern accepts. No WhatsApp is sent.
--  * Rewards: the admin sets the list, an intern asks, the admin approves. A day-off reward is saved as approved paid leave.
-- Safe to run more than once.

alter table public.in_settings add column if not exists points_from date not null default '2027-01-01';
alter table public.in_tasks add column if not exists worth int check (worth between 0 and 1000);

create table if not exists public.in_extra (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 160),
  details text not null default '',
  worth int not null check (worth between 1 and 1000),
  due_date date,
  ref_link text not null default '',
  proof_needed int not null default 0 check (proof_needed between 0 and 10),
  everyone boolean not null default false,
  people uuid[] not null default '{}',
  slots int check (slots > 0),                      -- how many interns can take it; null = no limit
  status text not null default 'open' check (status in ('open', 'closed')),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now());
create table if not exists public.in_extra_ans (
  extra_id uuid not null references public.in_extra(id) on delete cascade,
  person_id uuid not null references public.in_people(id) on delete cascade,
  accepted boolean not null,
  task_id uuid references public.in_tasks(id) on delete set null,
  at timestamptz not null default now(),
  primary key (extra_id, person_id));
create table if not exists public.in_rewards (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 120),
  details text not null default '',
  cost int not null check (cost between 1 and 100000),
  days_off int not null default 0 check (days_off between 0 and 10),
  active boolean not null default true,
  created_at timestamptz not null default now());
create table if not exists public.in_redeems (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.in_people(id) on delete cascade,
  reward_id uuid references public.in_rewards(id) on delete set null,
  title text not null,                              -- title, cost and days as they were when the intern asked
  cost int not null check (cost > 0),
  days_off int not null default 0,
  day date,
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  admin_note text not null default '',
  decided_by uuid, decided_at timestamptz,
  created_at timestamptz not null default now());
create index if not exists in_redeems_person on public.in_redeems (person_id);
create index if not exists in_extra_ans_person on public.in_extra_ans (person_id);

alter table public.in_extra enable row level security;
alter table public.in_extra_ans enable row level security;
alter table public.in_rewards enable row level security;
alter table public.in_redeems enable row level security;
revoke all on public.in_extra, public.in_extra_ans, public.in_rewards, public.in_redeems from anon, authenticated;
grant select on public.in_extra, public.in_extra_ans, public.in_redeems to authenticated;
grant select, insert, update on public.in_rewards to authenticated;
grant all on public.in_extra, public.in_extra_ans, public.in_rewards, public.in_redeems to service_role;
drop policy if exists in_read on public.in_extra;
create policy in_read on public.in_extra for select using (public.in_mgr() or (public.in_member() and (everyone or public.in_my_id() = any (people))));
drop policy if exists in_read on public.in_extra_ans;
create policy in_read on public.in_extra_ans for select using (public.in_mgr() or person_id = public.in_my_id());
drop policy if exists in_read on public.in_redeems;
create policy in_read on public.in_redeems for select using (public.in_mgr() or person_id = public.in_my_id());
drop policy if exists in_read on public.in_rewards;
create policy in_read on public.in_rewards for select using (public.in_mgr() or (active and public.in_member()));
drop policy if exists in_mgr_ins on public.in_rewards;
create policy in_mgr_ins on public.in_rewards for insert with check (public.in_mgr());
drop policy if exists in_mgr_upd on public.in_rewards;
create policy in_mgr_upd on public.in_rewards for update using (public.in_mgr()) with check (public.in_mgr());

insert into public.in_rewards (title, details, cost, days_off)
select '1 extra day off', 'One paid day off on a working day you choose.', 100, 1 where not exists (select 1 from public.in_rewards);

-- ---------------------------------------------------------------- points
-- earned from start day (or p_from, if later) up to and including p_to
create or replace function public.in_points_sum(p_person uuid, p_from date default null, p_to date default null) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(sum(t.awarded), 0)::int from public.in_tasks t, public.in_settings s
   where s.id = 1 and t.person_id = p_person and t.status = 'done'
     and (t.reviewed_at at time zone 'Asia/Kolkata')::date >= greatest(s.points_from, coalesce(p_from, s.points_from))
     and (p_to is null or (t.reviewed_at at time zone 'Asia/Kolkata')::date <= p_to)
$$;
-- what can still be spent: earned, minus used, minus requests waiting for an answer
create or replace function public.in_points_free(p_person uuid) returns int
language sql stable security definer set search_path = public as $$
  select public.in_points_sum(p_person) - coalesce((select sum(cost) from public.in_redeems where person_id = p_person and status in ('pending', 'approved')), 0)::int
$$;
revoke all on function public.in_points_sum(uuid, date, date), public.in_points_free(uuid) from public, anon, authenticated;

-- ranking by points for a month; the balance is shown to the admin only
create or replace function public.in_points_board(p_month date default null)
returns table (person_id uuid, name text, team text, points int, tasks int, extra int, total int, free int, place int)
language sql stable security definer set search_path = public as $$
  with m as (select date_trunc('month', coalesce(p_month, public.in_today()))::date a, (date_trunc('month', coalesce(p_month, public.in_today())) + interval '1 month - 1 day')::date b),
  r as (select p.id, p.name, p.team, public.in_points_sum(p.id, m.a, m.b) pts, public.in_points_sum(p.id) tot, c.n, c.x
    from public.in_people p cross join m cross join lateral (
      select count(*)::int n, (count(*) filter (where t.worth > 1))::int x from public.in_tasks t, public.in_settings s
       where s.id = 1 and t.person_id = p.id and t.status = 'done' and (t.reviewed_at at time zone 'Asia/Kolkata')::date between greatest(m.a, s.points_from) and m.b) c
    where p.status = 'active' and p.role = 'intern' and (public.in_mgr() or public.in_member()))
  select r.id, r.name, r.team, r.pts, r.n, r.x, r.tot, case when public.in_mgr() then public.in_points_free(r.id) end, (rank() over (order by r.pts desc))::int
    from r order by r.pts desc, r.name
$$;

-- best of a period: most points; if equal, more approved tasks; if still equal, they share it
create or replace function public.in_points_top(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with r as (select p.id, p.name, p.team, public.in_points_sum(p.id, p_from, p_to) points,
      (select count(*) from public.in_tasks t, public.in_settings s where s.id = 1 and t.person_id = p.id and t.status = 'done'
         and (t.reviewed_at at time zone 'Asia/Kolkata')::date between greatest(p_from, s.points_from) and p_to)::int tasks
      from public.in_people p where p.status = 'active' and p.role = 'intern'),
  k as (select r.*, rank() over (order by points desc, tasks desc) n from r where points > 0)
  select jsonb_build_object('from', p_from, 'to', p_to, 'people', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'team', team, 'points', points, 'tasks', tasks) order by name) from k where n = 1), '[]'))
$$;
revoke all on function public.in_points_top(date, date) from public, anon, authenticated;

create or replace function public.in_points_me() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); s public.in_settings; mgr boolean := public.in_mgr(); mon date := date_trunc('week', public.in_today())::date;   -- Monday
begin
  if me is null and not mgr then raise exception 'You are not on the intern list'; end if;
  select * into s from public.in_settings where id = 1;
  return jsonb_build_object('from', s.points_from, 'on', public.in_today() >= s.points_from,
    -- intern of the week: last full week (Monday to Sunday), and who leads this week
    'week', jsonb_build_object('last', public.in_points_top(mon - 7, mon - 1), 'now', public.in_points_top(mon, mon + 6)),
    'waiting', case when mgr then (select count(*) from public.in_redeems where status = 'pending') else 0 end)
    || case when me is null then '{}'::jsonb else jsonb_build_object(
    'free', public.in_points_free(me), 'total', public.in_points_sum(me), 'month', public.in_points_sum(me, date_trunc('month', public.in_today())::date),
    'offers', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'details', x.details, 'worth', x.worth, 'due_date', x.due_date, 'ref_link', x.ref_link,
        'proof_needed', x.proof_needed, 'everyone', x.everyone or cardinality(x.people) > 1, 'left', x.slots - x.taken) order by x.created_at desc)
      from (select e.*, (select count(*) from public.in_extra_ans a where a.extra_id = e.id and a.accepted) taken from public.in_extra e) x
      where x.status = 'open' and (x.everyone or me = any (x.people)) and (x.due_date is null or x.due_date >= public.in_today()) and (x.slots is null or x.taken < x.slots)
        and not exists (select 1 from public.in_extra_ans a where a.extra_id = x.id and a.person_id = me)), '[]'),
    'earned', coalesce((select jsonb_agg(h) from (select t.title, t.awarded, t.worth, t.reviewed_at from public.in_tasks t
      where t.person_id = me and t.status = 'done' and t.awarded > 0 and (t.reviewed_at at time zone 'Asia/Kolkata')::date >= s.points_from order by t.reviewed_at desc limit 50) h), '[]')) end;
end $$;

-- ---------------------------------------------------------------- extra tasks
create or replace function public.in_extra_save(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare r uuid; ppl uuid[]; grp uuid := nullif(p->>'group_id', '')::uuid; ev boolean := coalesce((p->>'everyone')::boolean, false); dd date := nullif(p->>'due_date', '')::date; w int := nullif(p->>'worth', '')::int;
begin
  if not public.in_mgr() then raise exception 'Only the admin can offer extra tasks'; end if;
  if coalesce(trim(p->>'title'), '') = '' then raise exception 'Say what the task is'; end if;
  if w is null or w < 1 or w > 1000 then raise exception 'Points must be between 1 and 1000'; end if;
  if dd < public.in_today() then raise exception 'The deadline has already passed'; end if;
  select coalesce(array_agg(id), '{}') into ppl from public.in_people where status = 'active' and role = 'intern'
    and (group_id = grp or id in (select jsonb_array_elements_text(coalesce(p->'people', '[]'))::uuid));
  if not ev and cardinality(ppl) = 0 then raise exception 'Choose who can take this task'; end if;
  insert into public.in_extra (title, details, worth, due_date, ref_link, proof_needed, everyone, people, slots, created_by)
  values (left(trim(p->>'title'), 160), left(coalesce(p->>'details', ''), 4000), w, dd, left(coalesce(p->>'ref_link', ''), 1000),
    least(greatest(coalesce(nullif(p->>'proof_needed', '')::int, 0), 0), 10), ev, case when ev then '{}' else ppl end, nullif(greatest(coalesce(nullif(p->>'slots', '')::int, 0), 0), 0), auth.uid())
  returning id into r;
  return r;
end $$;
create or replace function public.in_extra_open(p_id uuid, p_open boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.in_mgr() then raise exception 'Only the admin can change extra tasks'; end if;
  update public.in_extra set status = case when p_open then 'open' else 'closed' end where id = p_id;
end $$;
create or replace function public.in_extra_answer(p_id uuid, p_yes boolean) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); x public.in_extra; t uuid;
begin
  if me is null then raise exception 'You are not on the intern list'; end if;
  select * into x from public.in_extra where id = p_id for update;   -- one at a time, so the last place goes to one intern
  if x.id is null or not (x.everyone or me = any (x.people)) then raise exception 'Task not found'; end if;
  if exists (select 1 from public.in_extra_ans where extra_id = p_id and person_id = me) then raise exception 'You already answered this one'; end if;
  if p_yes then
    if x.status <> 'open' or x.due_date < public.in_today() then raise exception 'This task is closed now'; end if;
    if x.slots is not null and (select count(*) from public.in_extra_ans where extra_id = p_id and accepted) >= x.slots then raise exception 'Someone else already took this task'; end if;
    -- created_by is the admin who offered it: whoever created a task may approve it
    insert into public.in_tasks (person_id, title, details, due_date, start_date, points, worth, ref_link, proof_needed, created_by)
    values (me, x.title, x.details, x.due_date, public.in_today(), x.worth, x.worth, x.ref_link, x.proof_needed, x.created_by) returning id into t;
  end if;
  insert into public.in_extra_ans (extra_id, person_id, accepted, task_id) values (p_id, me, p_yes, t);
  return t;
end $$;

-- ---------------------------------------------------------------- rewards
create or replace function public.in_redeem_ask(p_reward uuid, p_day date default null, p_note text default '') returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); w public.in_rewards; r uuid; f int; wd int[];
begin
  if me is null then raise exception 'You are not on the intern list'; end if;
  perform 1 from public.in_people where id = me for update;          -- two quick taps can't spend the same points
  select * into w from public.in_rewards where id = p_reward and active;
  if w.id is null then raise exception 'This reward is not available now'; end if;
  f := public.in_points_free(me);
  if f < w.cost then raise exception 'You need % points for this. You have %.', w.cost, greatest(f, 0); end if;
  if w.days_off > 0 then
    select workdays into wd from public.in_settings where id = 1;
    if p_day is null or p_day <= public.in_today() then raise exception 'Choose a day from tomorrow onwards'; end if;
    if not (extract(dow from p_day)::int = any (wd)) then raise exception 'That day is already off. Choose a working day.'; end if;
  end if;
  insert into public.in_redeems (person_id, reward_id, title, cost, days_off, day, note)
  values (me, w.id, w.title, w.cost, w.days_off, case when w.days_off > 0 then p_day end, left(trim(coalesce(p_note, '')), 500)) returning id into r;
  return r;
end $$;
create or replace function public.in_redeem_cancel(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.in_redeems set status = 'cancelled' where id = p_id and person_id = public.in_my_id() and status = 'pending';
end $$;
create or replace function public.in_redeem_decide(p_id uuid, p_ok boolean, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
declare r public.in_redeems; q uuid; d date; n int := 0; wd int[];
begin
  if not public.in_mgr() then raise exception 'Only the admin can approve rewards'; end if;
  select * into r from public.in_redeems where id = p_id for update;
  if r.id is null then raise exception 'Request not found'; end if;
  if r.status <> 'pending' then raise exception 'This request was already %', r.status; end if;
  if p_ok and public.in_points_free(r.person_id) < 0 then raise exception 'They no longer have enough points for this'; end if;
  update public.in_redeems set status = case when p_ok then 'approved' else 'declined' end, admin_note = left(coalesce(p_note, ''), 500), decided_by = auth.uid(), decided_at = now() where id = p_id;
  if p_ok and r.days_off > 0 then
    -- the last day is the Nth working day from the chosen one
    select workdays into wd from public.in_settings where id = 1;
    d := r.day - 1;
    while n < r.days_off loop d := d + 1; if extract(dow from d)::int = any (wd) then n := n + 1; end if; end loop;
    insert into public.in_requests (person_id, kind, day_from, day_to, reason) values (r.person_id, 'leave', r.day, d, 'Reward: ' || r.title || ' (' || r.cost || ' points)') returning id into q;
    perform public.in_request_decide(q, true, 'Points reward', true);
  end if;
end $$;

-- ---------------------------------------------------------------- existing task functions
-- in_task_create: the admin's task form now sends "worth" (1 when left empty). Rows made without it count as regular tasks.
CREATE OR REPLACE FUNCTION public.in_task_create(p_people uuid[], p jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x uuid; n int := 0; me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); f jsonb := coalesce(p->'files', '[]');
  grp uuid := nullif(p->>'group_id', '')::uuid; par public.in_tasks; b uuid := gen_random_uuid(); ppl uuid[] := coalesce(p_people, '{}');
  sd date := nullif(p->>'start_date', '')::date; dd date := nullif(p->>'due_date', '')::date; t public.in_tasks; pr public.in_people;
  hid boolean := coalesce((p->>'hidden')::boolean, false); pn int := least(greatest(coalesce(nullif(p->>'proof_needed', '')::int, 0), 0), 10);
begin
  if me is null and not mgr then raise exception 'You are not on the intern list'; end if;
  if coalesce(trim(p->>'title'), '') = '' then raise exception 'Say or type what the task is'; end if;
  if jsonb_typeof(f) <> 'array' or jsonb_array_length(f) > 10 then raise exception 'Up to 10 photos or voice notes'; end if;
  if exists (select 1 from jsonb_array_elements(f) e where e->>'kind' not in ('photo', 'voice') or (e->>'path') not like auth.uid()::text || '/%') then raise exception 'Bad attachment'; end if;
  if sd is not null and dd is not null and dd < sd then raise exception 'The deadline is before the start date'; end if;
  if hid and not mgr then raise exception 'Only the admin can post hidden tasks'; end if;
  if hid and (sd is null or sd <= public.in_today()) then hid := false; end if;   -- hidden only makes sense for a later start date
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
    insert into public.in_tasks (person_id, title, details, due_date, start_date, priority, points, worth, files, from_person, parent_id, group_id, batch, transcript, ref_link, cred_email, cred_password, hidden, notify_pending, proof_needed)
    values (x, left(trim(p->>'title'), 160), coalesce(p->>'details', ''), dd, sd, coalesce(nullif(p->>'priority', ''), 'normal'),
            case when mgr then coalesce(nullif(p->>'worth', '')::int, nullif(p->>'points', '')::int, 10) else 0 end,
            case when mgr and nullif(p->>'worth', '') is not null then least(1000, greatest(0, (p->>'worth')::int)) end, f, me, par.id, grp, b,
            left(coalesce(p->>'transcript', ''), 6000), left(coalesce(p->>'ref_link', ''), 1000),
            case when mgr then left(coalesce(p->>'cred_email', ''), 200) else '' end, case when mgr then left(coalesce(p->>'cred_password', ''), 200) else '' end, hid, hid, pn)
    returning * into t;
    if not hid then perform public.in_wa('in_task_assigned', pr.phone, array[public.in_first(pr.name), t.title,
      coalesce(to_char(t.start_date, 'DD Mon YYYY'), 'Today'), coalesce(to_char(t.due_date, 'DD Mon YYYY'), 'No deadline')]); end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Choose who the task is for'; end if;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.in_task_review(p_task uuid, p_ok boolean, p_feedback text DEFAULT ''::text, p_points integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t public.in_tasks; base int;
begin
  select * into t from public.in_tasks where id = p_task;
  if t.id is null then raise exception 'Task not found'; end if;
  if not public.in_mgr() and t.created_by is distinct from auth.uid() then raise exception 'Only the person who sent the task or a mentor can approve it'; end if;
  -- from the start day: what the admin set, or 1 for a regular task (0 for a task an intern sent)
  select case when public.in_today() >= s.points_from then coalesce(t.worth, least(t.points, 1)) else t.points end into base from public.in_settings s where s.id = 1;
  base := coalesce(base, t.points);
  if not public.in_mgr() then p_points := least(coalesce(p_points, base), base); end if;   -- senders can't raise points
  update public.in_tasks set status = case when p_ok then 'done' else 'doing' end, feedback = left(coalesce(p_feedback, ''), 2000),
         awarded = case when p_ok then least(1000, greatest(0, coalesce(p_points, base))) else 0 end, reviewed_at = now()
   where id = p_task returning * into t;
  if t.id is null then raise exception 'Task not found'; end if;
  return to_jsonb(t);
end $function$;

do $$ declare f text; begin
  foreach f in array array['in_points_board(date)', 'in_points_me()', 'in_extra_save(jsonb)', 'in_extra_open(uuid, boolean)', 'in_extra_answer(uuid, boolean)',
    'in_redeem_ask(uuid, date, text)', 'in_redeem_cancel(uuid)', 'in_redeem_decide(uuid, boolean, text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated, service_role';
  end loop;
end $$;
