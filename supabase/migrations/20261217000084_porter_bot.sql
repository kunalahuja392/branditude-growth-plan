-- Porter booking robot (17 Dec 2026). Porter stopped its food API but agreed (by phone with Kunal) to us booking
-- food trips from the Branditude Porter account. Porter books only in its app / enterprise dashboard, so a small robot
-- (bots/porter-bot, runs on an always-on server) does it. fd-delivery puts work in fd_porter_jobs and waits for the
-- answer; the robot claims jobs with its own key (internal_secrets.porter_bot_key) and reports back.
-- Porter then shows up as one more partner in "Book rider" (fastest at a fair price), next to Borzo/Shadowfax/Shiprocket.
create table if not exists public.fd_porter_jobs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders (id) on delete cascade,
  action text not null check (action in ('quote', 'book', 'track', 'cancel', 'signin_start', 'signin_otp', 'signout')),
  payload jsonb not null default '{}',
  status text not null default 'queued' check (status in ('queued', 'working', 'done', 'failed')),
  result jsonb not null default '{}',
  error text not null default '',
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  done_at timestamptz
);
create index if not exists fd_porter_jobs_queue on public.fd_porter_jobs (status, created_at);
alter table public.fd_porter_jobs enable row level security;   -- no policies: only the server functions touch it

-- one row: is the robot online and signed in?
create table if not exists public.fd_porter_bot (
  id int primary key default 1 check (id = 1),
  state text not null default 'offline' check (state in ('offline', 'signed_out', 'awaiting_otp', 'ready', 'broken')),
  phone text not null default '',   -- the Porter Enterprise login (email)
  wallet numeric,
  note text not null default '',
  last_seen timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.fd_porter_bot (id) values (1) on conflict do nothing;
alter table public.fd_porter_bot enable row level security;
drop policy if exists fd_porter_bot_staff on public.fd_porter_bot;
create policy fd_porter_bot_staff on public.fd_porter_bot for select using (public.is_staff());

alter table public.fd_settings drop constraint if exists fd_settings_partner_pick_check;
alter table public.fd_settings add constraint fd_settings_partner_pick_check check (partner_pick in ('auto', 'porter', 'borzo', 'shadowfax', 'shiprocket'));

insert into public.internal_secrets (key, value)
select 'porter_bot_key', encode(gen_random_bytes(24), 'hex') where not exists (select 1 from public.internal_secrets where key = 'porter_bot_key');

-- old finished jobs (and any OTP in them) don't linger
create or replace function public.fd_porter_jobs_clean() returns void language sql security definer set search_path = public as $$
  update public.fd_porter_jobs set payload = '{}' where action = 'signin_otp' and payload <> '{}' and created_at < now() - interval '10 minutes';
  update public.fd_porter_jobs set status = 'failed', error = 'Robot did not answer in time', done_at = now() where status in ('queued', 'working') and created_at < now() - interval '5 minutes';
  update public.fd_porter_bot set state = 'offline', updated_at = now() where state <> 'offline' and (last_seen is null or last_seen < now() - interval '3 minutes');
  delete from public.fd_porter_jobs where created_at < now() - interval '30 days';
$$;
revoke execute on function public.fd_porter_jobs_clean() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'fd-porter-jobs-clean';
    perform cron.schedule('fd-porter-jobs-clean', '* * * * *', 'select public.fd_porter_jobs_clean()');
  end if;
end $$;
