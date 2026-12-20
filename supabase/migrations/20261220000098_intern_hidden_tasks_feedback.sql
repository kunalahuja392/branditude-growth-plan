-- Interns: (1) hidden tasks — posted ahead for a later start date but shown to the intern only from that day
-- (not hidden = visible straight away, as before); (2) feedback — the admin posts feedback to an intern, a group or everyone,
-- interns see it, mark it seen and can send feedback back to the admin.
alter table public.in_tasks add column if not exists hidden boolean not null default false;
alter table public.in_tasks add column if not exists notify_pending boolean not null default false;

drop policy if exists in_read on public.in_tasks;
create policy in_read on public.in_tasks for select using (
  public.in_mgr() or created_by = auth.uid()
  or (person_id in (select id from public.in_people where user_id = auth.uid()) and (not hidden or start_date <= public.in_today())));

create or replace function public.in_task_create(p_people uuid[], p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x uuid; n int := 0; me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); f jsonb := coalesce(p->'files', '[]');
  grp uuid := nullif(p->>'group_id', '')::uuid; par public.in_tasks; b uuid := gen_random_uuid(); ppl uuid[] := coalesce(p_people, '{}');
  sd date := nullif(p->>'start_date', '')::date; dd date := nullif(p->>'due_date', '')::date; t public.in_tasks; pr public.in_people;
  hid boolean := coalesce((p->>'hidden')::boolean, false);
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
    insert into public.in_tasks (person_id, title, details, due_date, start_date, priority, points, files, from_person, parent_id, group_id, batch, transcript, ref_link, cred_email, cred_password, hidden, notify_pending)
    values (x, left(trim(p->>'title'), 160), coalesce(p->>'details', ''), dd, sd, coalesce(nullif(p->>'priority', ''), 'normal'),
            case when mgr then coalesce(nullif(p->>'points', '')::int, 10) else 0 end, f, me, par.id, grp, b,
            left(coalesce(p->>'transcript', ''), 6000), left(coalesce(p->>'ref_link', ''), 1000),
            case when mgr then left(coalesce(p->>'cred_email', ''), 200) else '' end, case when mgr then left(coalesce(p->>'cred_password', ''), 200) else '' end, hid, hid)
    returning * into t;
    if not hid then perform public.in_wa('in_task_assigned', pr.phone, array[public.in_first(pr.name), t.title,
      coalesce(to_char(t.start_date, 'DD Mon YYYY'), 'Today'), coalesce(to_char(t.due_date, 'DD Mon YYYY'), 'No deadline')]); end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Choose who the task is for'; end if;
  return n;
end $$;

create or replace function public.in_wa_tick() returns setof public.in_wa_queue
language plpgsql security definer set search_path = public as $$
declare s public.in_settings; now_ist timestamp := now() at time zone 'Asia/Kolkata'; d date := public.in_today(); r record; sm jsonb; att text; cl text;
begin
  select * into s from public.in_settings where id = 1;
  -- hidden tasks: tell the intern on the morning their task becomes visible (from 9 am)
  if now_ist::time >= '09:00' then
    for r in select t.id, t.title, t.start_date, t.due_date, p.name, p.phone from public.in_tasks t join public.in_people p on p.id = t.person_id
              where t.hidden and t.notify_pending and t.start_date <= d and t.status <> 'done' and p.status = 'active' loop
      perform public.in_wa('in_task_assigned', r.phone, array[public.in_first(r.name), r.title, 'Today', coalesce(to_char(r.due_date, 'DD Mon YYYY'), 'No deadline')]);
      update public.in_tasks set notify_pending = false where id = r.id;
    end loop;
  end if;
  -- one day before the deadline (from 10 am)
  if now_ist::time >= '10:00' then
    for r in select t.id, t.title, t.due_date, t.status, p.name, p.phone from public.in_tasks t join public.in_people p on p.id = t.person_id
              where t.status <> 'done' and t.due_date = d + 1 and t.reminded_on is null and p.status = 'active' and not (t.hidden and t.start_date > d) loop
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

-- ================================================================ feedback
create table if not exists public.in_feedback (
  id          uuid primary key default gen_random_uuid(),
  to_person   uuid references public.in_people(id) on delete cascade,      -- null = to the admin
  from_person uuid references public.in_people(id) on delete set null,     -- null = a Branditude team login (admin)
  kind        text not null default 'note' check (kind in ('praise', 'improve', 'note')),
  body        text not null check (length(trim(body)) between 1 and 3000),
  task_id     uuid references public.in_tasks(id) on delete set null,
  batch       uuid,
  seen_at     timestamptz,
  created_by  uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists in_feedback_to on public.in_feedback (to_person, created_at desc);
alter table public.in_feedback enable row level security;
drop policy if exists in_fb_read on public.in_feedback;
create policy in_fb_read on public.in_feedback for select using (public.in_mgr() or to_person = public.in_my_id() or (from_person is not null and from_person = public.in_my_id()));
grant select on public.in_feedback to authenticated;

-- admin → people / a group / everyone; intern → admin (p_people empty, no group)
create or replace function public.in_feedback_post(p_people uuid[], p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); x uuid; n int := 0; b uuid := gen_random_uuid();
  ppl uuid[] := coalesce(p_people, '{}'); grp uuid := nullif(p->>'group_id', '')::uuid; k text := coalesce(nullif(p->>'kind', ''), 'note');
  body text := left(trim(coalesce(p->>'body', '')), 3000);
begin
  if me is null and not mgr then raise exception 'You are not on the intern list'; end if;
  if body = '' then raise exception 'Write the feedback'; end if;
  if k not in ('praise', 'improve', 'note') then k := 'note'; end if;
  if not mgr then   -- an intern can only write to the admin
    insert into public.in_feedback (to_person, from_person, kind, body, batch) values (null, me, 'note', body, b);
    return 1;
  end if;
  if coalesce((p->>'everyone')::boolean, false) then ppl := ppl || array(select id from public.in_people where status = 'active' and role = 'intern' and not id = any (ppl)); end if;
  if grp is not null then ppl := ppl || array(select id from public.in_people where group_id = grp and status = 'active' and not id = any (ppl)); end if;
  foreach x in array ppl loop
    if not exists (select 1 from public.in_people where id = x and status = 'active') then continue; end if;
    insert into public.in_feedback (to_person, from_person, kind, body, task_id, batch) values (x, me, k, body, nullif(p->>'task_id', '')::uuid, b);
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Choose who the feedback is for'; end if;
  return n;
end $$;

create or replace function public.in_feedback_seen(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.in_feedback set seen_at = coalesce(seen_at, now())
   where id = p_id and ((to_person is not null and to_person = public.in_my_id()) or (to_person is null and public.in_mgr()));
end $$;

create or replace function public.in_feedback_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.in_mgr() then raise exception 'Only the admin can delete feedback'; end if;
  delete from public.in_feedback where id = p_id;
end $$;

revoke execute on function public.in_feedback_post(uuid[], jsonb), public.in_feedback_seen(uuid), public.in_feedback_delete(uuid) from public, anon;
grant execute on function public.in_feedback_post(uuid[], jsonb), public.in_feedback_seen(uuid), public.in_feedback_delete(uuid) to authenticated;
