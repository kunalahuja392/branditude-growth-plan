-- Intern daily reports need a mentor's approval.
--   pending (new or edited) → approved, or returned with a comment (the intern edits and it goes back to pending).
--   Only approved reports count on the leaderboard and appear in the college report.

alter table public.in_reports add column if not exists status text not null default 'pending' check (status in ('pending', 'approved', 'returned'));
alter table public.in_reports add column if not exists reviewed_by uuid references auth.users(id);
alter table public.in_reports add column if not exists reviewed_at timestamptz;
create index if not exists in_reports_pending on public.in_reports (status, day) where status = 'pending';

-- mentors change status only through in_report_review (comment-only edits stay allowed)
drop policy if exists in_mgr_write on public.in_reports;
revoke update on public.in_reports from authenticated;
grant update (comment) on public.in_reports to authenticated;
create policy in_mgr_write on public.in_reports for update using (public.in_mgr()) with check (public.in_mgr());

-- editing a report sends it back for approval
create or replace function public.in_report_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := public.in_my_id(); r public.in_reports;
begin
  if v is null then raise exception 'You are not on the intern list'; end if;
  if coalesce(trim(p->>'done'), '') = '' then raise exception 'Write what you did today'; end if;
  insert into public.in_reports (person_id, day, done, next, blockers, hours)
  values (v, public.in_today(), trim(p->>'done'), coalesce(p->>'next', ''), coalesce(p->>'blockers', ''), nullif(p->>'hours', '')::numeric)
  on conflict (person_id, day) do update set done = excluded.done, next = excluded.next, blockers = excluded.blockers, hours = excluded.hours,
         status = 'pending', reviewed_by = null, reviewed_at = null
  returning * into r;
  return to_jsonb(r);
end $$;

-- approve or send back one or many reports
create or replace function public.in_report_review(p_ids uuid[], p_ok boolean, p_comment text default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.in_mgr() then raise exception 'Only mentors can approve reports'; end if;
  if not p_ok and coalesce(trim(p_comment), '') = '' then raise exception 'Say what to change'; end if;
  update public.in_reports set status = case when p_ok then 'approved' else 'returned' end, reviewed_by = auth.uid(), reviewed_at = now(),
         comment = case when p_comment is null then comment else left(trim(p_comment), 1000) end
   where id = any(coalesce(p_ids, '{}'));
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.in_report_review(uuid[], boolean, text) from public, anon;
grant execute on function public.in_report_review(uuid[], boolean, text) to authenticated;

-- leaderboard: only approved reports earn the point
create or replace function public.in_leaderboard(p_month date default null) returns table (person_id uuid, name text, team text, points int, tasks_done int, days int, reports int)
language sql stable security definer set search_path = public as $$
  with m as (select date_trunc('month', coalesce(p_month, public.in_today()))::date s),
  pp as (select p.* from public.in_people p where p.status = 'active' and p.role = 'intern')
  select pp.id, pp.name, pp.team,
    (coalesce((select sum(t.awarded) from public.in_tasks t, m where t.person_id = pp.id and t.status = 'done' and t.reviewed_at >= m.s and t.reviewed_at < m.s + interval '1 month'), 0)
     + 2 * (select count(*) from public.in_attendance a, m where a.person_id = pp.id and a.day >= m.s and a.day < m.s + interval '1 month' and a.check_in is not null)
     + (select count(*) from public.in_reports r, m where r.person_id = pp.id and r.status = 'approved' and r.day >= m.s and r.day < m.s + interval '1 month'))::int,
    (select count(*) from public.in_tasks t, m where t.person_id = pp.id and t.status = 'done' and t.reviewed_at >= m.s and t.reviewed_at < m.s + interval '1 month')::int,
    (select count(*) from public.in_attendance a, m where a.person_id = pp.id and a.day >= m.s and a.day < m.s + interval '1 month' and a.check_in is not null)::int,
    (select count(*) from public.in_reports r, m where r.person_id = pp.id and r.status = 'approved' and r.day >= m.s and r.day < m.s + interval '1 month')::int
  from pp where public.in_mgr() or exists (select 1 from public.in_people me where me.user_id = auth.uid() and me.status = 'active')
  order by 4 desc, 2
$$;
