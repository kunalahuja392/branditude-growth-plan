-- Club backups: the full history of one club (from its start to that day) in one file.
-- Owners download it any time; every Monday a copy is saved here (last 12 kept) and emailed to the club.
-- Branditude admins can restore a club exactly to a backup (the club's current data is saved first, so a restore can be undone).

alter table public.gc_settings add column if not exists backup_email text;

create table if not exists public.gc_backups (
  id          bigserial primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  kind        text not null default 'weekly' check (kind in ('weekly','manual','before_restore')),
  data        jsonb not null,
  rows        int not null default 0,
  bytes       int not null default 0,
  emailed_to  text,
  email_status text,
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now()
);
create index if not exists gc_backups_b on public.gc_backups (business_id, created_at desc);
alter table public.gc_backups enable row level security;
revoke all on public.gc_backups from anon, authenticated;   -- only through the functions below

-- tables in the order they are restored (parents first); intervals and LP games belong to sessions
create or replace function public.gc_backup_tables() returns text[] language sql immutable as $$
  select array['gc_settings','gc_stations','gc_rules','gc_products','gc_membership_plans','customers','gc_bills','gc_bookings','gc_sessions',
               'gc_intervals','gc_lp_segments','gc_memberships','gc_items','gc_payments','gc_membership_uses','gc_stock_counts',
               'gc_expenses','gc_cash_days','visits','gc_wa_log']
$$;

create or replace function public.gc_backup_build(b uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t text; rows jsonb; out jsonb := '{}'; n int := 0; counts jsonb := '{}'; biz public.businesses;
begin
  select * into biz from public.businesses where id = b; if not found then raise exception 'Business not found'; end if;
  foreach t in array public.gc_backup_tables() loop
    if to_regclass('public.' || t) is null then continue; end if;
    if t in ('gc_intervals','gc_lp_segments') then
      execute format('select coalesce(jsonb_agg(to_jsonb(x) order by x.id), ''[]'') from public.%I x where x.session_id in (select id from public.gc_sessions where business_id = $1)', t) into rows using b;
    else
      execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x where x.business_id = $1', t) into rows using b;
    end if;
    out := out || jsonb_build_object(t, rows); counts := counts || jsonb_build_object(t, jsonb_array_length(rows)); n := n + jsonb_array_length(rows);
  end loop;
  return jsonb_build_object('format', 'branditude-gaming-backup', 'version', 1, 'business', jsonb_build_object('id', biz.id, 'name', biz.name, 'slug', biz.slug),
    'exported_at', now(), 'rows', n, 'counts', counts, 'tables', out);
end $$;
revoke execute on function public.gc_backup_build(uuid) from public, anon, authenticated;

-- download now (owner, or Branditude admin)
create or replace function public.gc_backup(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_staff() or public.gc_can_setup(p_business)) then raise exception 'Only the owner can download a backup'; end if;
  return public.gc_backup_build(p_business);
end $$;
revoke execute on function public.gc_backup(uuid) from public, anon;
grant execute on function public.gc_backup(uuid) to authenticated;

-- list saved backups (no data)
create or replace function public.gc_backup_list(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_staff() or public.gc_can_setup(p_business)) then raise exception 'Only the owner can see backups'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'rows', rows, 'bytes', bytes, 'emailed_to', emailed_to, 'email_status', email_status, 'created_at', created_at) order by created_at desc), '[]')
          from public.gc_backups where business_id = p_business);
end $$;
revoke execute on function public.gc_backup_list(uuid) from public, anon;
grant execute on function public.gc_backup_list(uuid) to authenticated;

create or replace function public.gc_backup_get(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.gc_backups;
begin
  select * into k from public.gc_backups where id = p_id; if not found then raise exception 'Backup not found'; end if;
  if not (public.is_staff() or public.gc_can_setup(k.business_id)) then raise exception 'Only the owner can download a backup'; end if;
  return k.data;
end $$;
revoke execute on function public.gc_backup_get(bigint) from public, anon;
grant execute on function public.gc_backup_get(bigint) to authenticated;

-- email one saved backup as an attachment (Resend; key in internal_secrets 'resend_api_key')
create or replace function public.gc_backup_send(p_id bigint) returns text
language plpgsql security definer set search_path = public as $$
declare k public.gc_backups; vkey text; frm text; dest text; nm text; fname text;
begin
  select * into k from public.gc_backups where id = p_id; if not found then return 'not found'; end if;
  select s.value into vkey from public.internal_secrets s where s.key = 'resend_api_key';
  frm := coalesce((select s.value from public.internal_secrets s where s.key = 'email_from'), 'Branditude Backups <onboarding@resend.dev>');
  dest := coalesce(nullif(trim((select backup_email from public.gc_settings where business_id = k.business_id)), ''),
                   nullif(trim((select email from public.businesses where id = k.business_id)), ''),
                   (select u.email from auth.users u join public.businesses b on b.owner_id = u.id where b.id = k.business_id));
  if vkey is null then update public.gc_backups set email_status = 'not sent: email not set up yet' where id = k.id; return 'no key'; end if;
  if dest is null then update public.gc_backups set email_status = 'not sent: no email address' where id = k.id; return 'no address'; end if;
  nm := coalesce((select name from public.businesses where id = k.business_id), 'Club');
  fname := regexp_replace(lower(nm), '[^a-z0-9]+', '-', 'g') || '-backup-' || to_char(k.created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD') || '.json';
  perform net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || vkey),
    body := jsonb_build_object('from', frm, 'to', jsonb_build_array(dest),
      'subject', nm || ' backup · ' || to_char(k.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY'),
      'html', '<p>Attached is the full backup of <b>' || nm || '</b> (everything from the start up to ' || to_char(k.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI am') || ', ' || k.rows || ' records).</p><p>Keep this email. Branditude can restore your club exactly to this file at any time.</p>',
      'attachments', jsonb_build_array(jsonb_build_object('filename', fname, 'content', translate(encode(convert_to(k.data::text, 'UTF8'), 'base64'), E'\n', ''))))
    , timeout_milliseconds := 60000);
  update public.gc_backups set emailed_to = dest, email_status = 'sent' where id = k.id;
  return 'sent';
end $$;
revoke execute on function public.gc_backup_send(bigint) from public, anon, authenticated;

-- save a backup now (owner) and email it
create or replace function public.gc_backup_save(p_business uuid, p_email boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb; k bigint; st text;
begin
  if not (public.is_staff() or public.gc_can_setup(p_business)) then raise exception 'Only the owner can save a backup'; end if;
  d := public.gc_backup_build(p_business);
  insert into public.gc_backups (business_id, kind, data, rows, bytes, created_by) values (p_business, 'manual', d, (d->>'rows')::int, octet_length(d::text), auth.uid()) returning id into k;
  if p_email then st := public.gc_backup_send(k); end if;
  return jsonb_build_object('id', k, 'rows', (d->>'rows')::int, 'email', st);
end $$;
revoke execute on function public.gc_backup_save(uuid, boolean) from public, anon;
grant execute on function public.gc_backup_save(uuid, boolean) to authenticated;

-- weekly: every club with gaming set up; keep the last 12 weekly copies per club
create or replace function public.gc_backup_weekly() returns int
language plpgsql security definer set search_path = public as $$
declare b uuid; d jsonb; k bigint; n int := 0;
begin
  for b in select s.business_id from public.gc_settings s join public.businesses x on x.id = s.business_id where x.status in ('active','trial') or x.lifetime loop
    d := public.gc_backup_build(b);
    insert into public.gc_backups (business_id, kind, data, rows, bytes) values (b, 'weekly', d, (d->>'rows')::int, octet_length(d::text)) returning id into k;
    perform public.gc_backup_send(k); n := n + 1;
    delete from public.gc_backups where business_id = b and kind = 'weekly' and id not in (select id from public.gc_backups where business_id = b and kind = 'weekly' order by created_at desc limit 12);
  end loop;
  return n;
end $$;
revoke execute on function public.gc_backup_weekly() from public, anon, authenticated;

-- restore a club exactly to a backup (Branditude admin only). Current data is saved first as 'before_restore'.
create or replace function public.gc_restore(p_business uuid, p_data jsonb, p_confirm text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t text; tbls text[] := public.gc_backup_tables(); i int; r jsonb; cur jsonb; n int := 0; skipped int := 0; seq text;
begin
  if not public.is_staff() then raise exception 'Only Branditude can restore a backup'; end if;
  if coalesce(p_confirm, '') <> 'RESTORE' then raise exception 'Type RESTORE to confirm'; end if;
  if p_data->>'format' <> 'branditude-gaming-backup' then raise exception 'This is not a Branditude club backup file'; end if;
  if (p_data->'business'->>'id')::uuid <> p_business then raise exception 'This backup belongs to % , not this club', p_data->'business'->>'name'; end if;
  -- 1. keep what's there now, so this restore can be undone
  cur := public.gc_backup_build(p_business);
  insert into public.gc_backups (business_id, kind, data, rows, bytes, created_by) values (p_business, 'before_restore', cur, (cur->>'rows')::int, octet_length(cur::text), auth.uid());
  -- 2. clear the club's gaming data (children first); customers and visits are merged, not cleared
  for i in reverse array_length(tbls, 1) .. 1 loop
    t := tbls[i];
    if to_regclass('public.' || t) is null or t in ('customers','visits') then continue; end if;
    if t in ('gc_intervals','gc_lp_segments') then
      execute format('delete from public.%I where session_id in (select id from public.gc_sessions where business_id = $1)', t) using p_business;
    else
      execute format('delete from public.%I where business_id = $1', t) using p_business;
    end if;
  end loop;
  -- 3. put the backup back, parents first
  foreach t in array tbls loop
    if to_regclass('public.' || t) is null or coalesce(jsonb_array_length(p_data->'tables'->t), 0) = 0 then continue; end if;
    if t in ('customers','visits') then
      for r in select * from jsonb_array_elements(p_data->'tables'->t) loop
        begin
          execute format('insert into public.%1$I select * from jsonb_populate_record(null::public.%1$I, $1) on conflict (id) do update set (%2$s) = (select %2$s from jsonb_populate_record(null::public.%1$I, $1))', t,
            (select string_agg(quote_ident(column_name), ', ') from information_schema.columns where table_schema = 'public' and table_name = t and column_name <> 'id')) using r;
          n := n + 1;
        exception when unique_violation then skipped := skipped + 1;
        end;
      end loop;
    else
      execute format('insert into public.%1$I select * from jsonb_populate_recordset(null::public.%1$I, $1)', t) using p_data->'tables'->t;
      n := n + jsonb_array_length(p_data->'tables'->t);
      seq := case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t and column_name = 'id') then pg_get_serial_sequence('public.' || t, 'id') end;
      if seq is not null then execute format('select setval(%L, greatest((select coalesce(max(id), 0) from public.%I), 1))', seq, t); end if;
    end if;
  end loop;
  return jsonb_build_object('restored', n, 'skipped_customers', skipped, 'backup_of', p_data->>'exported_at');
end $$;
revoke execute on function public.gc_restore(uuid, jsonb, text) from public, anon;
grant execute on function public.gc_restore(uuid, jsonb, text) to authenticated;

create or replace function public.gc_restore_saved(p_id bigint, p_confirm text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.gc_backups;
begin
  if not public.is_staff() then raise exception 'Only Branditude can restore a backup'; end if;
  select * into k from public.gc_backups where id = p_id; if not found then raise exception 'Backup not found'; end if;
  return public.gc_restore(k.business_id, k.data, p_confirm);
end $$;
revoke execute on function public.gc_restore_saved(bigint, text) from public, anon;
grant execute on function public.gc_restore_saved(bigint, text) to authenticated;

-- Branditude admin: set up the email sending key (never readable back)
create or replace function public.admin_set_email_key(p_key text, p_from text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  if nullif(trim(p_key), '') is not null then
    insert into public.internal_secrets (key, value) values ('resend_api_key', trim(p_key)) on conflict (key) do update set value = excluded.value;
  end if;
  if nullif(trim(p_from), '') is not null then
    insert into public.internal_secrets (key, value) values ('email_from', trim(p_from)) on conflict (key) do update set value = excluded.value;
  end if;
end $$;
revoke execute on function public.admin_set_email_key(text, text) from public, anon;
grant execute on function public.admin_set_email_key(text, text) to authenticated;

create or replace function public.admin_email_status() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  return jsonb_build_object('key_set', exists (select 1 from public.internal_secrets where key = 'resend_api_key'),
    'from', coalesce((select value from public.internal_secrets where key = 'email_from'), 'Branditude Backups <onboarding@resend.dev>'));
end $$;
revoke execute on function public.admin_email_status() from public, anon;
grant execute on function public.admin_email_status() to authenticated;

-- every Monday 3:07 am IST (Sunday 21:37 UTC)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('gc-backup-weekly') where exists (select 1 from cron.job where jobname = 'gc-backup-weekly');
    perform cron.schedule('gc-backup-weekly', '37 21 * * 0', $job$ select public.gc_backup_weekly(); $job$);
  end if;
end $$;
