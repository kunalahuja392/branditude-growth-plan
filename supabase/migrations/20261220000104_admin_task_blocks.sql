-- Admin's own tasks grouped under the blocks of the weekly routine (e.g. "Sales · Branditude", "Website · Hitech Pathshala").
-- A task with a block is a subtask of that block. "Not done" (or left unmarked) moves it to the NEXT DAY THAT BLOCK RUNS,
-- at the block's start time, not simply to the next working day. Tasks without a block keep the old rule.

create table if not exists public.in_routine (
  id         uuid primary key default gen_random_uuid(),
  area       text not null check (length(trim(area)) between 1 and 80),       -- block name, e.g. 'Website · Hitech Pathshala'
  dows       int[] not null default '{1,2,3,4,5,6}',                          -- 0 = Sunday … 6 = Saturday
  starts     time not null,
  ends       time not null,
  sort       int not null default 0,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (created_by, area)
);
alter table public.in_routine enable row level security;
drop policy if exists in_routine_own on public.in_routine;
create policy in_routine_own on public.in_routine for all
  using (public.in_mgr() and created_by = auth.uid()) with check (public.in_mgr() and created_by = auth.uid());
grant select, insert, update, delete on public.in_routine to authenticated;

alter table public.in_agenda add column if not exists area text not null default '' check (length(area) <= 80);

-- next day on or after d (strictly after when p_after) that the caller's block runs; null when the block is unknown
create or replace function public.in_area_next(p_area text, d date, p_after boolean default true) returns table (day date, at time)
language sql stable security definer set search_path = public as $$
  select x::date, r.starts
    from public.in_routine r, generate_series(d + case when p_after then 1 else 0 end, d + 14, interval '1 day') x
   where r.created_by = auth.uid() and r.area = p_area and extract(dow from x)::int = any (r.dows)
   order by x limit 1
$$;

create or replace function public.in_agenda_mark(p_id uuid, p_done boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.in_agenda; nd date; nt time;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  select * into a from public.in_agenda where id = p_id and created_by = auth.uid() for update;
  if a.id is null then raise exception 'Task not found'; end if;
  if p_done then
    update public.in_agenda set done = true, done_at = now() where id = p_id returning * into a;
  else
    if a.area <> '' then select n.day, n.at into nd, nt from public.in_area_next(a.area, greatest(a.day, public.in_today())) n; end if;
    update public.in_agenda set done = false, done_at = null, first_day = coalesce(first_day, day),
      day = coalesce(nd, public.in_next_workday(greatest(day, public.in_today()))),
      at  = case when nd is not null then nt else at end,
      moves = moves + 1 where id = p_id returning * into a;
  end if;
  return to_jsonb(a);
end $$;

-- unmarked tasks from earlier days come forward: block tasks to the block's next run (today if it runs today), others to today
create or replace function public.in_agenda_carry() returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; r record; nd date; nt time;
begin
  if not public.in_mgr() then return 0; end if;
  for r in select * from public.in_agenda where created_by = auth.uid() and not done and day < public.in_today() for update loop
    nd := null; nt := null;
    if r.area <> '' then select x.day, x.at into nd, nt from public.in_area_next(r.area, public.in_today(), false) x; end if;
    update public.in_agenda set first_day = coalesce(first_day, day), day = coalesce(nd, public.in_today()),
      at = case when nd is not null then nt else at end, moves = moves + 1 where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on function public.in_area_next(text, date, boolean) from public, anon;
grant execute on function public.in_area_next(text, date, boolean) to authenticated;

-- Kunal's weekly routine (super admin), Asia/Kolkata. After-midnight blocks belong to the next calendar day (Tue–Sun).
insert into public.in_routine (area, dows, starts, ends, sort, created_by)
select v.area, v.dows::int[], v.starts::time, v.ends::time, v.sort, p.id
  from public.profiles p,
  (values ('Sales · Legal Wegal',        '{1,2,3,4,5,6}', '11:00', '12:30', 10),
          ('Sales · Branditude',         '{1,2,3,4,5,6}', '12:30', '13:30', 20),
          ('Sales · Hitech Pathshala',   '{1,2,3,4,5,6}', '13:30', '14:30', 30),
          ('Website · Hitech Pathshala', '{1,2}',         '15:00', '16:30', 40),
          ('Website · Branditude',       '{3,4}',         '15:00', '16:30', 41),
          ('Website · Back of House Co', '{3,4}',         '15:00', '16:30', 42),
          ('Website · Legal Wegal',      '{5,6}',         '15:00', '16:30', 43),
          ('SEO · other websites',       '{1,2,3,4,5,6}', '16:30', '17:00', 50),
          ('Waffle Co',                  '{1,2,3,4,5,6}', '17:00', '18:00', 60),
          ('Dripin Works',               '{1,2,3,4,5,6}', '18:00', '19:00', 70),
          ('Instagram & LinkedIn',       '{0,2,3,4,5,6}', '00:00', '01:00', 80),
          ('Task allocation',            '{0,2,3,4,5,6}', '01:00', '01:30', 90)) as v(area, dows, starts, ends, sort)
 where p.email = 'kunalahuja392@gmail.com'
on conflict (created_by, area) do nothing;
