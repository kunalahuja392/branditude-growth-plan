-- Interns mail, Gmail-style: star, archive, trash (restore / delete forever), mark unread, and drafts.
alter table public.in_mail add column if not exists starred boolean not null default false;
alter table public.in_mail add column if not exists archived boolean not null default false;
alter table public.in_mail add column if not exists trashed_at timestamptz;
create index if not exists in_mail_star on public.in_mail (person_id) where starred;
grant update (read, starred, archived, trashed_at) on public.in_mail to authenticated;

-- drafts: one row per unsent email, private to the mailbox owner
create table if not exists public.in_mail_drafts (
  id          uuid primary key default gen_random_uuid(),
  person_id   uuid not null references public.in_people(id) on delete cascade,
  to_addrs    text not null default '',
  cc_addrs    text not null default '',
  subject     text not null default '',
  text_body   text not null default '',
  in_reply_to text,
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now()
);
create index if not exists in_mail_drafts_p on public.in_mail_drafts (person_id, updated_at desc);
alter table public.in_mail_drafts enable row level security;
drop policy if exists in_md_own on public.in_mail_drafts;
create policy in_md_own on public.in_mail_drafts for all
  using (person_id in (select id from public.in_people where user_id = auth.uid()))
  with check (person_id in (select id from public.in_people where user_id = auth.uid()) and length(text_body) < 100000);
drop policy if exists in_md_admin on public.in_mail_drafts;
create policy in_md_admin on public.in_mail_drafts for select using (public.in_mgr());
revoke all on public.in_mail_drafts from anon;
grant select, insert, update, delete on public.in_mail_drafts to authenticated;

-- unread count = inbox, not archived, not in trash
create or replace function public.in_mail_unread() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.in_mail m join public.in_people p on p.id = m.person_id
  where p.user_id = auth.uid() and m.folder = 'inbox' and not m.read and not m.archived and m.trashed_at is null
$$;
