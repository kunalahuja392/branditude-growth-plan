-- Admin's own tasks (Calendar → My tasks, also on the Dashboard): Done / Not done.
-- "Not done" moves the task to the next working day; tasks left unmarked on a past day are carried to today automatically.
alter table public.in_agenda add column if not exists notes      text not null default '' check (length(notes) <= 1000);
alter table public.in_agenda add column if not exists first_day  date;          -- the day it was first planned for
alter table public.in_agenda add column if not exists moves      int not null default 0;
alter table public.in_agenda add column if not exists done_at    timestamptz;

-- next working day after d (working days from the portal rules)
create or replace function public.in_next_workday(d date) returns date
language sql stable security definer set search_path = public as $$
  select min(x)::date from generate_series(d + 1, d + 8, interval '1 day') x
   where extract(dow from x)::int = any (coalesce((select workdays from public.in_settings where id = 1), '{1,2,3,4,5,6}'))
$$;

create or replace function public.in_agenda_mark(p_id uuid, p_done boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.in_agenda;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  select * into a from public.in_agenda where id = p_id and created_by = auth.uid() for update;
  if a.id is null then raise exception 'Task not found'; end if;
  if p_done then
    update public.in_agenda set done = true, done_at = now() where id = p_id returning * into a;
  else
    update public.in_agenda set done = false, done_at = null, first_day = coalesce(first_day, day),
      day = public.in_next_workday(greatest(day, public.in_today())), moves = moves + 1 where id = p_id returning * into a;
  end if;
  return to_jsonb(a);
end $$;

-- unmarked tasks from earlier days come forward to today
create or replace function public.in_agenda_carry() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.in_mgr() then return 0; end if;
  update public.in_agenda set first_day = coalesce(first_day, day), day = public.in_today(), moves = moves + 1
   where created_by = auth.uid() and not done and day < public.in_today();
  get diagnostics n = row_count;
  return n;
end $$;

do $$ declare f text; begin
  foreach f in array array['in_agenda_mark(uuid,boolean)', 'in_agenda_carry()', 'in_next_workday(date)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
