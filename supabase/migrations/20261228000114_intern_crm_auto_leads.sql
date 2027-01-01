-- Intern portal CRM: every lead lands in in_clients by itself, gets an owner and a next follow-up date.
-- Sources: "Contact us" on scale.branditudeglobal.com (site_leads), the contact form on branditudeglobal.com (bg_enquiries),
-- and plan enquiries, call-back requests and sign-ups on Scale (leads).
-- The automation is installed SWITCHED OFF (in_crm.auto_on = false); the admin turns it on in the portal: CRM → Automation.
-- Nothing here sends a message to a lead, and nothing deletes or overwrites a client that is already in the CRM.
-- Safe to run more than once.

-- the branditudeglobal.com contact form's table (already live; written by the site-enquiry edge function)
create table if not exists public.bg_enquiries (
  id uuid primary key default gen_random_uuid(), no bigint generated always as identity,
  name text not null, email text not null default '', phone text not null default '', business text not null default '',
  service text not null default '', message text not null default '', page text not null default '', source text not null default '',
  is_test boolean not null default false, mailed_at timestamptz, mail_error text, created_at timestamptz not null default now()
);
alter table public.bg_enquiries enable row level security;

/* ------------------------------------------------------------ clients: where they came from and when to call next */
alter table public.in_clients
  add column if not exists source          text not null default 'manual' check (length(source) <= 30),
  add column if not exists email           text not null default '' check (length(email) <= 160),
  add column if not exists city            text not null default '' check (length(city) <= 80),
  add column if not exists next_follow     date,           -- null on clients added before this: the portal then uses last update + 3 days
  add column if not exists last_enquiry_at timestamptz,    -- last time they contacted us through a website
  add column if not exists enquiries       int not null default 0,
  add column if not exists paid_at         timestamptz;    -- their plan payment was confirmed on Scale

-- the next follow-up date moves by itself when the status changes or a follow-up is counted (a date set by hand wins); never a Sunday
create or replace function public.in_follow_after(p_status text) returns date
language sql stable set search_path = public as $$
  select d + case when extract(dow from d) = 0 then 1 else 0 end from (select public.in_today()
    + case p_status when 'validated' then 0 when 'demo_booked' then 1 when 'free_trial' then 3 else 2 end as d) x
$$;
create or replace function public.in_clients_follow() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.next_follow is null and new.status not in ('continued','dropped') then new.next_follow := public.in_follow_after(new.status); end if;
  elsif new.status is distinct from old.status and new.status in ('continued','dropped') then new.next_follow := null;
  elsif new.next_follow is not distinct from old.next_follow and new.status not in ('continued','dropped')
    and (new.status is distinct from old.status or new.followups > old.followups) then
    new.next_follow := public.in_follow_after(case when new.status = 'validated' and new.followups > old.followups then 'followed_up' else new.status end);
  end if;
  return new;
end $$;
drop trigger if exists in_clients_follow on public.in_clients;
create trigger in_clients_follow before insert or update on public.in_clients for each row execute function public.in_clients_follow();

/* ------------------------------------------------------------ automation settings + which lead became which client */
create table if not exists public.in_crm (
  id         int primary key default 1 check (id = 1),
  auto_on    boolean not null default false,
  auto_since timestamptz,                                                      -- leads from this moment on come in by themselves
  share      text not null default 'turns' check (share in ('turns','pick')),  -- turns: given to the sales team one by one · pick: first come, first served
  sources    text[] not null default '{website,branditude,scale_enquiry,scale_signup}',
  updated_at timestamptz not null default now()
);
insert into public.in_crm (id) values (1) on conflict do nothing;
create table if not exists public.in_lead_links (
  source    text not null,
  ref       uuid not null,
  client_id uuid references public.in_clients(id) on delete set null,   -- stays when a client is deleted, so the lead doesn't come back
  is_new    boolean not null default true,                              -- false: the person was already in the CRM
  at        timestamptz not null default now(),
  primary key (source, ref)
);
create index if not exists in_lead_links_client on public.in_lead_links (client_id);
alter table public.in_crm enable row level security;
alter table public.in_lead_links enable row level security;
revoke all on public.in_crm, public.in_lead_links from anon, authenticated;

-- every lead table in one shape. Test entries, demo shops, customers of resellers, and won / lost / already taken leads are left out.
create or replace function public.in_crm_feed()
returns table (source text, ref uuid, at timestamptz, name text, phone text, email text, business text, city text, need text, message text, trial boolean, label text)
language sql stable security definer set search_path = public as $$
  select 'website', l.id, l.created_at, l.name, l.phone, '', l.business, l.city, l.need, l.message, false, 'Scale website lead #' || l.no
    from public.site_leads l where l.status = 'new'
  union all
  select 'branditude', b.id, b.created_at, b.name, b.phone, b.email, b.business, '', b.service, b.message, false, 'Branditude website enquiry #' || b.no
    from public.bg_enquiries b where not b.is_test
  union all
  select case when l.source = 'registration' then 'scale_signup' else 'scale_enquiry' end, l.id, l.created_at,
         coalesce(nullif(trim(l.contact_name), ''), l.business_name), coalesce(l.phone, ''), coalesce(l.email, ''), l.business_name, coalesce(l.city, ''),
         coalesce(p.name, ''), coalesce(l.message, ''), l.source = 'registration' and coalesce(z.status = 'trial', false),
         case when l.source = 'registration' then 'Scale sign-up ' else 'Scale enquiry ' end || l.ref
    from public.leads l left join public.packages p on p.id = l.package_id left join public.businesses z on z.id = l.business_id
   where l.status not in ('won','lost') and coalesce(not z.is_demo and z.reseller_id is null, true)
$$;

-- whose turn it is: the sales-team intern who got the fewest leads in the last 30 days, then the one who has waited longest
create or replace function public.in_crm_next() returns uuid
language sql stable security definer set search_path = public as $$
  select p.id from public.in_sales_team t join public.in_people p on p.id = t.person_id and p.status = 'active'
    left join lateral (select count(*) n, max(k.at) last from public.in_lead_links k join public.in_clients c on c.id = k.client_id
                        where c.person_id = p.id and k.is_new and k.at > now() - interval '30 days') x on true
   where t.until >= public.in_today() order by x.n, x.last nulls first, p.name limit 1
$$;

-- one lead → the CRM. The same person (phone, or email when there is no phone match) is never added twice:
-- their client gets a note and comes up for a call today, and keeps its owner and status.
create or replace function public.in_crm_take_in(p_source text, p_ref uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare l record; s public.in_crm; c public.in_clients; k text; who uuid; note text;
begin
  perform pg_advisory_xact_lock(hashtext('in_crm'));   -- one at a time, so two forms sent together can't make two clients
  if exists (select 1 from public.in_lead_links where source = p_source and ref = p_ref) then return null; end if;
  select * into l from public.in_crm_feed() f where f.source = p_source and f.ref = p_ref;
  if not found then return null; end if;
  select * into s from public.in_crm where id = 1;
  k := right(regexp_replace(l.phone, '\D', '', 'g'), 10);
  select * into c from public.in_clients x
   where (length(k) = 10 and right(regexp_replace(x.phone, '\D', '', 'g'), 10) = k) or (l.email <> '' and lower(x.email) = lower(l.email))
   order by (length(k) = 10 and right(regexp_replace(x.phone, '\D', '', 'g'), 10) = k) desc, (x.status <> 'dropped') desc, (x.person_id is not null) desc, x.sr desc limit 1;
  who := case when c.person_id is not null then c.person_id when s.share = 'turns' then public.in_crm_next() end;
  note := l.label || coalesce(' · ' || nullif(l.need, ''), '');
  if c.id is null then
    insert into public.in_clients (name, phone, email, business, city, source, status, person_id, group_id, arrive_date, next_follow, last_enquiry_at, enquiries, notes)
    values (left(trim(l.name), 120), left(l.phone, 20), left(l.email, 160), left(l.business, 120), left(l.city, 80), l.source, case when l.trial then 'free_trial' else 'validated' end,
            who, (select group_id from public.in_people where id = who), (l.at at time zone 'Asia/Kolkata')::date, public.in_today(), l.at, 1,
            left(note || coalesce(E'\n' || nullif(l.message, ''), ''), 3000))
    returning * into c;
    insert into public.in_client_log (client_id, status, note, by_user) values (c.id, c.status, 'Came in by itself: ' || note, null);
    insert into public.in_lead_links (source, ref, client_id, is_new) values (p_source, p_ref, c.id, true);
  else
    update public.in_clients set person_id = who, email = case when email = '' then left(l.email, 160) else email end, city = case when city = '' then left(l.city, 80) else city end,
      last_enquiry_at = greatest(last_enquiry_at, l.at), enquiries = enquiries + 1, next_follow = public.in_today() where id = c.id returning * into c;
    -- logged as 'note', not as the client's status: a second 'continued' entry would move an old sale into this week's challenge
    insert into public.in_client_log (client_id, status, note, by_user) values (c.id, 'note', left('Contacted us again: ' || note || coalesce(' · ' || nullif(l.message, ''), ''), 500), null);
    insert into public.in_lead_links (source, ref, client_id, is_new) values (p_source, p_ref, c.id, false);
  end if;
  if p_source = 'website' then
    update public.site_leads set status = 'taken', client_id = c.id, taken_by = c.person_id, taken_at = case when c.person_id is not null then now() end where id = p_ref;
  end if;
  return c.id;
end $$;

-- runs when a website saves a lead. A problem here never blocks the visitor's form; the 10-minute check picks the lead up again.
create or replace function public.in_crm_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare src text := case tg_table_name when 'site_leads' then 'website' when 'bg_enquiries' then 'branditude' else 'scale_enquiry' end;
begin
  if tg_table_name = 'leads' then if new.source = 'registration' then src := 'scale_signup'; end if; end if;
  if exists (select 1 from public.in_crm where id = 1 and auto_on and src = any (sources)) then
    begin perform public.in_crm_take_in(src, new.id); exception when others then raise warning 'in_crm % %: %', src, new.id, sqlerrm; end;
  end if;
  return null;
end $$;
drop trigger if exists zz_in_crm on public.site_leads;
drop trigger if exists zz_in_crm on public.bg_enquiries;
drop trigger if exists zz_in_crm on public.leads;
create trigger zz_in_crm after insert on public.site_leads   for each row execute function public.in_crm_trg();
create trigger zz_in_crm after insert on public.bg_enquiries for each row execute function public.in_crm_trg();
create trigger zz_in_crm after insert on public.leads        for each row execute function public.in_crm_trg();

-- plan payment confirmed on Scale → the client is marked Paid and comes up today. The intern still moves it to Continued, so the challenge rules don't change.
create or replace function public.in_crm_paid() returns trigger
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if not exists (select 1 from public.in_crm where id = 1 and auto_on) then return null; end if;
  begin
    select client_id into cid from public.in_lead_links where ref = new.id and source in ('scale_signup','scale_enquiry');
    if cid is not null then
      update public.in_clients set paid_at = now(), next_follow = public.in_today() where id = cid;
      insert into public.in_client_log (client_id, status, note, by_user) values (cid, 'note', 'Payment confirmed on Scale (' || new.ref || ')', null);
    end if;
  exception when others then raise warning 'in_crm_paid %: %', new.id, sqlerrm; end;
  return null;
end $$;
drop trigger if exists zz_in_crm_paid on public.leads;
create trigger zz_in_crm_paid after update of status on public.leads for each row when (new.status = 'won' and old.status <> 'won') execute function public.in_crm_paid();

-- takes in the leads that are waiting. p_all: also the ones from before the automation was switched on.
create or replace function public.in_crm_sweep(p_all boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare s public.in_crm; r record; n int := 0;
begin
  select * into s from public.in_crm where id = 1;
  if not p_all and not s.auto_on then return 0; end if;
  for r in select f.source, f.ref from public.in_crm_feed() f where f.source = any (s.sources) and (p_all or f.at >= s.auto_since)
             and not exists (select 1 from public.in_lead_links k where k.source = f.source and k.ref = f.ref) order by f.at limit 500 loop
    begin if public.in_crm_take_in(r.source, r.ref) is not null then n := n + 1; end if;
    exception when others then raise warning 'in_crm % %: %', r.source, r.ref, sqlerrm; end;
  end loop;
  return n;
end $$;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then perform cron.schedule('in-crm-10min', '*/10 * * * *', 'select public.in_crm_sweep()'); end if;
end $$;

/* ------------------------------------------------------------ portal: automation card (admin) */
create or replace function public.in_crm_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.in_crm;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  select * into s from public.in_crm where id = 1;
  return jsonb_build_object('on', s.auto_on, 'since', s.auto_since, 'share', s.share, 'sources', to_jsonb(s.sources),
    'waiting', coalesce((select jsonb_object_agg(source, n) from (select f.source, count(*) n from public.in_crm_feed() f
        where not exists (select 1 from public.in_lead_links k where k.source = f.source and k.ref = f.ref) group by 1) w), '{}'),
    'came_in', (select count(*) from public.in_lead_links where at > now() - interval '30 days'),
    'team', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'until', t.until, 'n',
        (select count(*) from public.in_lead_links k join public.in_clients c on c.id = k.client_id where c.person_id = p.id and k.is_new and k.at > now() - interval '30 days')) order by p.name)
      from public.in_sales_team t join public.in_people p on p.id = t.person_id and p.status = 'active' where t.until >= public.in_today()), '[]'));
end $$;
create or replace function public.in_crm_set(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(p->'sources', '[]')) x where x not in ('website','branditude','scale_enquiry','scale_signup')) then raise exception 'Unknown source'; end if;
  update public.in_crm set
    auto_since = case when (p->>'on')::boolean and not auto_on then now() else auto_since end,
    auto_on = coalesce((p->>'on')::boolean, auto_on), share = coalesce(p->>'share', share),
    sources = case when p ? 'sources' then array(select jsonb_array_elements_text(p->'sources')) else sources end, updated_at = now() where id = 1;
  return public.in_crm_state();
end $$;
create or replace function public.in_crm_bring_in() returns int
language plpgsql security definer set search_path = public as $$
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  return public.in_crm_sweep(true);
end $$;
-- give chosen clients to one intern, or (p_person null) share them in equal turns among the sales team
create or replace function public.in_clients_assign(p_ids uuid[], p_person uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare team uuid[]; i int := 0; cid uuid; who uuid;
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  if p_person is null then
    select array_agg(p.id order by p.name) into team from public.in_sales_team t join public.in_people p on p.id = t.person_id and p.status = 'active' where t.until >= public.in_today();
    if team is null then raise exception 'Add interns to the sales team first'; end if;
  elsif not exists (select 1 from public.in_people where id = p_person and status = 'active') then raise exception 'This intern is not active'; end if;
  for cid in select id from public.in_clients where id = any (p_ids) order by sr for update loop
    who := coalesce(p_person, team[i % cardinality(team) + 1]); i := i + 1;
    update public.in_clients set person_id = who, group_id = (select group_id from public.in_people where id = who) where id = cid;
    insert into public.in_client_log (client_id, status, note, by_person) values (cid, 'note', 'Given to ' || (select name from public.in_people where id = who), public.in_my_id());
  end loop;
  return i;
end $$;

/* ------------------------------------------------------------ portal: save, follow-up, new-lead pool (same calls as before, a few more fields) */
create or replace function public.in_client_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); c public.in_clients; old public.in_clients; st text := nullif(p->>'status', '');
  pid uuid; adm public.in_settings; pr public.in_people;
begin
  if me is null and not mgr then raise exception 'Not allowed'; end if;
  if st is not null and st not in ('validated','demo_booked','free_trial','followed_up','quotation','continued','dropped') then raise exception 'Unknown status'; end if;
  if nullif(p->>'source', '') is not null and p->>'source' not in ('manual','website','branditude','scale_enquiry','scale_signup','whatsapp','call','walk_in','referral','instagram','google','other') then raise exception 'Unknown source'; end if;
  if nullif(p->>'id', '') is not null then
    select * into old from public.in_clients where id = (p->>'id')::uuid for update;
    if old.id is null or (not mgr and old.person_id is distinct from me) then raise exception 'Not allowed'; end if;
  end if;
  pid := case when mgr then case when p ? 'person_id' then nullif(p->>'person_id', '')::uuid else old.person_id end else me end;
  if old.id is null then
    if coalesce(trim(p->>'name'), '') = '' then raise exception 'Enter the client name'; end if;
    insert into public.in_clients (name, phone, business, status, arrive_date, person_id, group_id, notes, source, email, city, next_follow)
    values (left(trim(p->>'name'), 120), left(regexp_replace(coalesce(p->>'phone', ''), '[^\d+]', '', 'g'), 20), left(coalesce(p->>'business', ''), 120), coalesce(st, 'validated'),
            coalesce(nullif(p->>'arrive_date', '')::date, public.in_today()), pid,
            case when mgr then nullif(p->>'group_id', '')::uuid else (select group_id from public.in_people where id = me) end, left(coalesce(p->>'notes', ''), 3000),
            coalesce(nullif(p->>'source', ''), 'manual'), left(trim(coalesce(p->>'email', '')), 160), left(trim(coalesce(p->>'city', '')), 80), nullif(p->>'next_follow', '')::date)
    returning * into c;
    insert into public.in_client_log (client_id, status, note, by_person) values (c.id, c.status, 'Added', me);
  else
    update public.in_clients set
      name = coalesce(nullif(left(trim(p->>'name'), 120), ''), name),
      phone = case when p ? 'phone' then left(regexp_replace(coalesce(p->>'phone', ''), '[^\d+]', '', 'g'), 20) else phone end,
      business = case when p ? 'business' then left(coalesce(p->>'business', ''), 120) else business end,
      arrive_date = coalesce(nullif(p->>'arrive_date', '')::date, arrive_date),
      notes = case when p ? 'notes' then left(coalesce(p->>'notes', ''), 3000) else notes end,
      source = coalesce(nullif(p->>'source', ''), source),
      email = case when p ? 'email' then left(trim(coalesce(p->>'email', '')), 160) else email end,
      city = case when p ? 'city' then left(trim(coalesce(p->>'city', '')), 80) else city end,
      next_follow = coalesce(nullif(p->>'next_follow', '')::date, next_follow),
      person_id = pid,
      group_id = case when mgr and p ? 'group_id' then nullif(p->>'group_id', '')::uuid else group_id end,
      status = coalesce(st, status),
      status_at = case when st is not null and st <> status then now() else status_at end,
      followups = case when st = 'followed_up' and status <> 'followed_up' then followups + 1 else followups end,
      continued_at = case when st = 'continued' and status <> 'continued' then now() when st is not null and st <> 'continued' then null else continued_at end
    where id = old.id returning * into c;
    if c.status <> old.status then insert into public.in_client_log (client_id, status, note, by_person) values (c.id, c.status, left(coalesce(p->>'log_note', ''), 500), me); end if;
  end if;
  -- WhatsApp to the admin when a client continues with Branditude
  if c.status = 'continued' and (old.id is null or old.status <> 'continued') then
    select * into adm from public.in_settings where id = 1; select * into pr from public.in_people where id = c.person_id;
    perform public.in_wa('in_client_won', adm.admin_phone, array[public.in_first(adm.admin_name), c.name || case when c.business <> '' then ' (' || c.business || ')' else '' end,
      coalesce(pr.name, 'Branditude team'), coalesce(nullif(c.phone, ''), '—'), to_char(public.in_today(), 'DD Mon YYYY')]);
  end if;
  return to_jsonb(c);
end $$;

drop function if exists public.in_client_followup(uuid, text);
create or replace function public.in_client_followup(p_client uuid, p_note text default '', p_next date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); c public.in_clients;
begin
  select * into c from public.in_clients where id = p_client for update;
  if c.id is null or (not public.in_mgr() and c.person_id is distinct from me) then raise exception 'Not allowed'; end if;
  update public.in_clients set followups = followups + 1,
    status = case when status in ('validated','demo_booked','free_trial') then 'followed_up' else status end,
    status_at = case when status in ('validated','demo_booked','free_trial') then now() else status_at end
   where id = p_client returning * into c;
  if p_next is not null then update public.in_clients set next_follow = p_next where id = p_client returning * into c;
  elsif c.status in ('continued','dropped') then update public.in_clients set next_follow = null where id = p_client returning * into c; end if;
  -- a follow-up after the sale is a 'note', so it can't move the sale to another week of the challenge
  insert into public.in_client_log (client_id, status, note, by_person) values (c.id, case when c.status = 'continued' then 'note' else c.status end,
    'Follow-up #' || c.followups || case when coalesce(p_note, '') <> '' then ': ' || left(p_note, 400) else '' end, me);
  return to_jsonb(c);
end $$;

-- pool for the sales team: website leads nobody has, and leads that came into the CRM without an owner (phone hidden until taken)
create or replace function public.in_leads() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.in_my_id(); mgr boolean := public.in_mgr();
begin
  if not public.in_on_sales_team() then return jsonb_build_object('allowed', false, 'leads', '[]'::jsonb); end if;
  return jsonb_build_object('allowed', true, 'mgr', mgr, 'leads', coalesce((select jsonb_agg(x.j order by x.open desc, x.at desc) from (
    select l.status = 'new' open, l.created_at at, jsonb_build_object(
      'id', l.id, 'no', l.no, 'name', l.name, 'business', l.business, 'city', l.city, 'need', l.need, 'message', l.message, 'status', l.status, 'source', 'website',
      'created_at', l.created_at, 'taken_at', l.taken_at, 'taken_by', l.taken_by, 'taken_name', (select name from public.in_people where id = l.taken_by), 'client_id', l.client_id,
      'phone', case when mgr or l.taken_by = me then l.phone else left(l.phone, 6) || '••••' || right(l.phone, 2) end) j
      from public.site_leads l where l.status = 'new' or l.taken_by = me or (mgr and l.taken_by is not null)
    union all
    select true, coalesce(c.last_enquiry_at, c.created_at), jsonb_build_object(
      'id', c.id, 'no', c.sr, 'name', c.name, 'business', c.business, 'city', c.city, 'need', '', 'message', c.notes, 'status', 'new', 'source', c.source,
      'created_at', coalesce(c.last_enquiry_at, c.created_at), 'client_id', c.id,
      'phone', case when mgr then c.phone when c.phone = '' then '' else left(c.phone, 6) || '••••' || right(c.phone, 2) end)
      from public.in_clients c where c.person_id is null and c.status not in ('continued','dropped') and exists (select 1 from public.in_lead_links k where k.client_id = c.id)) x), '[]'::jsonb));
end $$;

create or replace function public.in_lead_take(p_lead uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); l public.site_leads; c public.in_clients;
begin
  if me is null or not public.in_on_sales_team() then raise exception 'Website leads are for the sales challenge team'; end if;
  -- already in the CRM without an owner
  update public.in_clients x set person_id = me, group_id = (select group_id from public.in_people where id = me)
   where x.id = p_lead and x.person_id is null and exists (select 1 from public.in_lead_links k where k.client_id = x.id) returning * into c;
  if c.id is not null then
    insert into public.in_client_log (client_id, status, note, by_person) values (c.id, 'note', 'Taken from new leads', me);
    update public.site_leads set taken_by = me, taken_at = now() where client_id = c.id and taken_by is null;
    return jsonb_build_object('ok', true, 'client_id', c.id, 'phone', c.phone);
  end if;
  update public.site_leads set status = 'taken', taken_by = me, taken_at = now() where id = p_lead and status = 'new' returning * into l;
  if l.id is null then raise exception 'Someone already took this lead. Pick another one.'; end if;
  insert into public.in_clients (name, phone, business, city, source, person_id, last_enquiry_at, enquiries, notes)
  values (l.name, left(l.phone, 20), l.business, l.city, 'website', me, l.created_at, 1, trim('Website lead #' || l.no || coalesce(' · ' || nullif(l.need, ''), '') || coalesce(' · ' || nullif(l.city, ''), '') || coalesce(E'\n' || nullif(l.message, ''), '')))
  returning * into c;
  insert into public.in_client_log (client_id, status, note, by_person) values (c.id, 'validated', 'Taken from website leads', me);
  insert into public.in_lead_links (source, ref, client_id) values ('website', l.id, c.id) on conflict do nothing;
  update public.site_leads set client_id = c.id where id = l.id;
  return jsonb_build_object('ok', true, 'client_id', c.id, 'phone', l.phone);
end $$;

revoke execute on function public.in_crm_feed(), public.in_crm_next(), public.in_crm_take_in(text, uuid), public.in_crm_sweep(boolean), public.in_crm_trg(), public.in_crm_paid() from public, anon, authenticated;
revoke execute on function public.in_crm_state(), public.in_crm_set(jsonb), public.in_crm_bring_in(), public.in_clients_assign(uuid[], uuid), public.in_client_save(jsonb),
  public.in_client_followup(uuid, text, date), public.in_leads(), public.in_lead_take(uuid) from public, anon;
grant execute on function public.in_crm_state(), public.in_crm_set(jsonb), public.in_crm_bring_in(), public.in_clients_assign(uuid[], uuid), public.in_client_save(jsonb),
  public.in_client_followup(uuid, text, date), public.in_leads(), public.in_lead_take(uuid) to authenticated;
