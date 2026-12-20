-- Website "Contact us" form on every sales page → leads that the sales-challenge interns pick in the intern portal.
create table if not exists public.site_leads (
  id         uuid primary key default gen_random_uuid(),
  no         bigint generated always as identity,
  name       text not null check (length(trim(name)) between 1 and 80),
  phone      text not null check (phone ~ '^\+?[0-9]{10,13}$'),
  business   text not null default '' check (length(business) <= 120),
  city       text not null default '' check (length(city) <= 60),
  need       text not null default '' check (length(need) <= 60),     -- which page / product they asked about
  message    text not null default '' check (length(message) <= 600),
  page       text not null default '' check (length(page) <= 120),
  status     text not null default 'new' check (status in ('new','taken','closed')),
  taken_by   uuid references public.in_people(id) on delete set null,
  taken_at   timestamptz,
  client_id  uuid references public.in_clients(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists site_leads_status on public.site_leads (status, created_at desc);
alter table public.site_leads enable row level security;
revoke all on public.site_leads from anon, authenticated;

-- Who may pick website leads: the interns on an active sales challenge (managers always can)
create table if not exists public.in_sales_team (
  person_id uuid primary key references public.in_people(id) on delete cascade,
  until     date not null default ((now() at time zone 'Asia/Kolkata')::date + 21)
);
alter table public.in_sales_team enable row level security;
revoke all on public.in_sales_team from anon, authenticated;
insert into public.in_sales_team (person_id, until)
select id, date '2027-01-10' from public.in_people
where id in ('444037b0-7bf0-4f36-ba1e-e1c7a0d0fa53','b35da982-ad0c-4857-8ede-042017c593fa','8739412f-4e5c-4f2a-a8a6-e442a47b226f','5d32abc6-6b86-4626-9ab3-f6856d94533b','f899c36f-f3d5-4a5b-8e10-b8d1205f9bbb')
on conflict do nothing;

create or replace function public.in_on_sales_team() returns boolean
language sql stable security definer set search_path = public as $$
  select public.in_mgr() or exists (select 1 from public.in_sales_team t where t.person_id = public.in_my_id() and t.until >= (now() at time zone 'Asia/Kolkata')::date)
$$;

-- public form: anyone can send; the same phone can't flood (1 per 10 minutes) and the table can't be read back
create or replace function public.site_lead_submit(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ph text := regexp_replace(coalesce(p->>'phone', ''), '[^0-9+]', '', 'g'); r public.site_leads;
begin
  if length(regexp_replace(ph, '\D', '', 'g')) = 10 then ph := '+91' || regexp_replace(ph, '\D', '', 'g'); end if;
  if ph !~ '^\+?[0-9]{10,13}$' then raise exception 'Enter a valid mobile number'; end if;
  if coalesce(trim(p->>'name'), '') = '' then raise exception 'Enter your name'; end if;
  if exists (select 1 from public.site_leads where phone = ph and created_at > now() - interval '10 minutes') then
    return jsonb_build_object('ok', true, 'dup', true); end if;
  if (select count(*) from public.site_leads where created_at > now() - interval '1 minute') > 30 then raise exception 'Please try again in a minute'; end if;
  insert into public.site_leads (name, phone, business, city, need, message, page)
  values (left(trim(p->>'name'), 80), ph, left(trim(coalesce(p->>'business', '')), 120), left(trim(coalesce(p->>'city', '')), 60),
          left(trim(coalesce(p->>'need', '')), 60), left(trim(coalesce(p->>'message', '')), 600), left(coalesce(p->>'page', ''), 120))
  returning * into r;
  return jsonb_build_object('ok', true, 'no', r.no);
end $$;
revoke execute on function public.site_lead_submit(jsonb) from public;
grant execute on function public.site_lead_submit(jsonb) to anon, authenticated;

-- intern portal: open leads (phone hidden until taken), my taken leads, and everything for managers
create or replace function public.in_leads() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := public.in_my_id(); mgr boolean := public.in_mgr();
begin
  if not public.in_on_sales_team() then return jsonb_build_object('allowed', false, 'leads', '[]'::jsonb); end if;
  return jsonb_build_object('allowed', true, 'mgr', mgr, 'leads', coalesce((select jsonb_agg(jsonb_build_object(
      'id', l.id, 'no', l.no, 'name', l.name, 'business', l.business, 'city', l.city, 'need', l.need, 'message', l.message, 'status', l.status,
      'created_at', l.created_at, 'taken_at', l.taken_at, 'taken_by', l.taken_by, 'taken_name', (select name from public.in_people where id = l.taken_by), 'client_id', l.client_id,
      'phone', case when mgr or l.taken_by = me then l.phone else left(l.phone, 6) || '••••' || right(l.phone, 2) end) order by (l.status = 'new') desc, l.created_at desc)
    from public.site_leads l where l.status = 'new' or l.taken_by = me or mgr), '[]'::jsonb));
end $$;

-- take a lead: first come, first served. It becomes the intern's client, so it counts in their sales challenge.
create or replace function public.in_lead_take(p_lead uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); l public.site_leads; c public.in_clients;
begin
  if me is null or not public.in_on_sales_team() then raise exception 'Website leads are for the sales challenge team'; end if;
  update public.site_leads set status = 'taken', taken_by = me, taken_at = now() where id = p_lead and status = 'new' returning * into l;
  if l.id is null then raise exception 'Someone already took this lead. Pick another one.'; end if;
  insert into public.in_clients (name, phone, business, person_id, notes)
  values (l.name, left(l.phone, 20), l.business, me, trim('Website lead #' || l.no || coalesce(' · ' || nullif(l.need, ''), '') || coalesce(' · ' || nullif(l.city, ''), '') || coalesce(E'\n' || nullif(l.message, ''), '')))
  returning * into c;
  insert into public.in_client_log (client_id, status, note, by_person) values (c.id, 'validated', 'Taken from website leads', me);
  update public.site_leads set client_id = c.id where id = l.id;
  return jsonb_build_object('ok', true, 'client_id', c.id, 'phone', l.phone);
end $$;

-- managers: add or remove someone from the leads team
create or replace function public.in_sales_team_set(p_person uuid, p_on boolean, p_until date default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.in_mgr() then raise exception 'Not allowed'; end if;
  if p_on then insert into public.in_sales_team (person_id, until) values (p_person, coalesce(p_until, (now() at time zone 'Asia/Kolkata')::date + 21))
    on conflict (person_id) do update set until = excluded.until;
  else delete from public.in_sales_team where person_id = p_person; end if;
end $$;

revoke execute on function public.in_on_sales_team(), public.in_leads(), public.in_lead_take(uuid), public.in_sales_team_set(uuid, boolean, date) from public, anon;
grant execute on function public.in_on_sales_team(), public.in_leads(), public.in_lead_take(uuid), public.in_sales_team_set(uuid, boolean, date) to authenticated;
