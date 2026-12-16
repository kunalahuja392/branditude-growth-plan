-- Intern portal email: every intern / mentor gets name@team.branditudeglobal.com.
--   Incoming: MX of team.branditudeglobal.com → Brevo inbound parsing → in-mail function (?k=<in_mail_hook>) → in_mail (inbox).
--   Outgoing: portal → in-mail function → Brevo transactional API → in_mail (sent).
-- Only the mailbox owner reads their mail. The main domain's email (kunal@branditudeglobal.com) is not touched.

alter table public.in_people add column if not exists mail_name text;   -- the part before @team.branditudeglobal.com
create unique index if not exists in_people_mail on public.in_people (lower(mail_name)) where mail_name is not null;
alter table public.in_people drop constraint if exists in_people_mail_ok;
alter table public.in_people add constraint in_people_mail_ok check (mail_name is null or mail_name ~ '^[a-z0-9]([a-z0-9._-]{0,38}[a-z0-9])?$');

create table if not exists public.in_mail (
  id          uuid primary key default gen_random_uuid(),
  person_id   uuid not null references public.in_people(id) on delete cascade,   -- whose mailbox
  folder      text not null check (folder in ('inbox', 'sent')),
  message_id  text not null,                 -- RFC Message-ID (for threading and de-duplication)
  in_reply_to text,
  from_addr   text not null,
  from_name   text not null default '',
  to_addrs    jsonb not null default '[]',   -- [{Address, Name}]
  cc_addrs    jsonb not null default '[]',
  subject     text not null default '',
  text_body   text not null default '',
  html_body   text,                          -- shown in a sandboxed frame only
  attachments jsonb not null default '[]',   -- [{name, type, size, path}] in bucket "in-mail"
  read        boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (person_id, folder, message_id)
);
create index if not exists in_mail_box on public.in_mail (person_id, folder, created_at desc);
alter table public.in_mail enable row level security;
drop policy if exists in_mail_read on public.in_mail;
create policy in_mail_read on public.in_mail for select using (person_id in (select id from public.in_people where user_id = auth.uid()));
drop policy if exists in_mail_mark on public.in_mail;
create policy in_mail_mark on public.in_mail for update using (person_id in (select id from public.in_people where user_id = auth.uid()))
  with check (person_id in (select id from public.in_people where user_id = auth.uid()));
drop policy if exists in_mail_del on public.in_mail;
create policy in_mail_del on public.in_mail for delete using (person_id in (select id from public.in_people where user_id = auth.uid()));
revoke all on public.in_mail from anon;
revoke insert, update on public.in_mail from authenticated;
grant select, delete on public.in_mail to authenticated;
grant update (read) on public.in_mail to authenticated;

-- secret in the inbound webhook URL (read by the in-mail function with the service role)
insert into public.internal_secrets (key, value)
select 'in_mail_hook', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
where not exists (select 1 from public.internal_secrets where key = 'in_mail_hook');

-- default mail names for people who have none: first name, else first.last, else first.last2…
create or replace function public.in_mail_default(p_name text, p_id uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare parts text[] := regexp_split_to_array(lower(regexp_replace(translate(coalesce(p_name, ''), 'āáàäâãēéèëêīíìïîōóòöôõūúùüûñç', 'aaaaaaeeeeeiiiiioooooouuuuunc'), '[^a-zA-Z ]', '', 'g')), '\s+');
        c text; n int := 1;
begin
  parts := array_remove(parts, '');
  if coalesce(array_length(parts, 1), 0) = 0 then return null; end if;
  c := parts[1];
  if exists (select 1 from public.in_people where lower(mail_name) = c and id <> p_id) and array_length(parts, 1) > 1 then c := parts[1] || '.' || parts[array_length(parts, 1)]; end if;
  while exists (select 1 from public.in_people where lower(mail_name) = c and id <> p_id) loop n := n + 1; c := regexp_replace(c, '\d+$', '') || n; end loop;
  return left(c, 40);
end $$;

create or replace function public.in_people_mail_default() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.mail_name is null or new.mail_name = '' then new.mail_name := public.in_mail_default(new.name, new.id); end if;
  new.mail_name := lower(new.mail_name);
  return new;
end $$;
drop trigger if exists in_people_mail_default on public.in_people;
create trigger in_people_mail_default before insert or update of mail_name, name on public.in_people for each row execute function public.in_people_mail_default();
update public.in_people set mail_name = null where mail_name is null;   -- fills existing rows

-- called by the in-mail function (service role) for each parsed inbound email
create or replace function public.in_mail_ingest(p jsonb, p_files jsonb default '{}') returns int
language plpgsql security definer set search_path = public as $$
declare a jsonb; local text; pid uuid; n int := 0; seen uuid[] := '{}';
begin
  for a in select * from jsonb_array_elements(coalesce(p->'Recipients', '[]') || coalesce(p->'To', '[]') || coalesce(p->'Cc', '[]')) loop
    local := lower(split_part(coalesce(a->>'Address', a #>> '{}'), '@', 1));
    continue when lower(split_part(coalesce(a->>'Address', a #>> '{}'), '@', 2)) <> 'team.branditudeglobal.com';
    select id into pid from public.in_people where lower(mail_name) = local and status = 'active';
    continue when pid is null or pid = any(seen);
    seen := seen || pid;
    insert into public.in_mail (person_id, folder, message_id, in_reply_to, from_addr, from_name, to_addrs, cc_addrs, subject, text_body, html_body, attachments)
    values (pid, 'inbox', coalesce(nullif(p->>'MessageId', ''), gen_random_uuid()::text), p->>'InReplyTo', coalesce(p#>>'{From,Address}', ''), coalesce(p#>>'{From,Name}', ''),
            coalesce(p->'To', '[]'), coalesce(p->'Cc', '[]'), left(coalesce(p->>'Subject', ''), 300),
            left(coalesce(p->>'RawTextBody', p->>'ExtractedMarkdownMessage', ''), 200000), left(p->>'RawHtmlBody', 500000), coalesce(p_files->(pid::text), '[]'))
    on conflict do nothing;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke execute on function public.in_mail_ingest(jsonb, jsonb) from public, anon, authenticated;

-- who receives an inbound email (so the function can store attachments in the right folders)
create or replace function public.in_mail_owners(p jsonb) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct pp.id), '{}') from jsonb_array_elements(coalesce(p->'Recipients', '[]') || coalesce(p->'To', '[]') || coalesce(p->'Cc', '[]')) a
    join public.in_people pp on lower(pp.mail_name) = lower(split_part(coalesce(a->>'Address', a #>> '{}'), '@', 1)) and pp.status = 'active'
   where lower(split_part(coalesce(a->>'Address', a #>> '{}'), '@', 2)) = 'team.branditudeglobal.com'
$$;
revoke execute on function public.in_mail_owners(jsonb) from public, anon, authenticated;

-- record a sent email (service role, after Brevo accepted it); 100 a day per person
create or replace function public.in_mail_sent(p_person uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  insert into public.in_mail (person_id, folder, message_id, in_reply_to, from_addr, from_name, to_addrs, cc_addrs, subject, text_body, html_body, attachments, read)
  values (p_person, 'sent', p->>'message_id', nullif(p->>'in_reply_to', ''), p->>'from_addr', coalesce(p->>'from_name', ''), coalesce(p->'to', '[]'), coalesce(p->'cc', '[]'),
          left(coalesce(p->>'subject', ''), 300), coalesce(p->>'text', ''), null, coalesce(p->'attachments', '[]'), true)
  returning id into v;
  return v;
end $$;
revoke execute on function public.in_mail_sent(uuid, jsonb) from public, anon, authenticated;

create or replace function public.in_mail_sent_today(p_person uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.in_mail where person_id = p_person and folder = 'sent' and created_at > now() - interval '1 day'
$$;
revoke execute on function public.in_mail_sent_today(uuid) from public, anon, authenticated;

create or replace function public.in_mail_unread() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.in_mail m join public.in_people p on p.id = m.person_id where p.user_id = auth.uid() and m.folder = 'inbox' and not m.read
$$;
revoke execute on function public.in_mail_unread() from public, anon;
grant execute on function public.in_mail_unread() to authenticated;

-- private bucket for mail attachments: <person id>/<file>, only the mailbox owner reads
do $$ begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit)
  values ('in-mail', 'in-mail', false, 15728640)
  on conflict (id) do update set public = false, file_size_limit = 15728640;
  drop policy if exists in_mail_files_read on storage.objects;
  create policy in_mail_files_read on storage.objects for select to authenticated
    using (bucket_id = 'in-mail' and (storage.foldername(name))[1] in (select id::text from public.in_people where user_id = auth.uid()));
  drop policy if exists in_mail_files_insert on storage.objects;
  create policy in_mail_files_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'in-mail' and (storage.foldername(name))[1] in (select id::text from public.in_people where user_id = auth.uid()));
end $$;
