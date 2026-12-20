-- Intern tasks not finished by their day move to the next day and are marked Delayed (first_due keeps the original day).
-- Runs every night just after midnight IST (pg_cron 'in-task-roll'); submitted (review) and done tasks never move.
alter table public.in_tasks add column if not exists first_due date;
alter table public.in_tasks add column if not exists delays int not null default 0;

create or replace function public.in_task_roll() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.in_tasks set first_due = coalesce(first_due, due_date), delays = public.in_today() - coalesce(first_due, due_date), due_date = public.in_today()
   where status in ('todo', 'doing') and due_date is not null and due_date < public.in_today();
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.in_task_roll() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'in-task-roll';
    perform cron.schedule('in-task-roll', '31 18 * * *', 'select public.in_task_roll()');   -- 18:31 UTC = 00:01 IST
  end if;
end $$;
