-- School edition (business type "School", same "classes" module as coaching)
--   * academic years; classes & sections are cl_batches with class_name / section / year_id; promotion to the next year
--   * fee structure: fee heads per year (instalment months, which classes), concessions, late fees, transport fees,
--     all raised by the same nightly fee run; parents can pay online with the school's own Razorpay keys (sc-pay function)
--   * exam terms on tests, term-wise report cards with grades and remarks; TC / bonafide / character certificates; ID cards
--   * homework and circulars for parents; transport routes with stops and fees

-- ---------------------------------------------------------------- business type, module, plans
insert into public.categories (name, slug, icon, sort)
select 'School', 'school', '🏫', 72 where not exists (select 1 from public.categories where slug = 'school');

update public.modules set categories = array(select distinct x from unnest(categories || '{school}'::text[]) x) where key = 'classes';

insert into public.packages (name, slug, tagline, monthly_price, yearly_price, features, modules, categories, is_popular, sort)
select * from (values
  ('School', 'school-basic', 'Admissions, fees, attendance and report cards for your school', 999.00, 9990.00,
   array['Classes and sections for each academic year, one-click promotion', 'Fee structure: tuition, annual, exam fees with instalments',
         'Sibling and staff concessions, automatic late fees', 'Parents pay fees online (your own Razorpay) or by UPI',
         'Attendance with absent alerts to parents on WhatsApp', 'Exams, term-wise report cards with grades',
         'TC, bonafide and character certificates; student ID cards', 'Homework and circulars on the parent app link',
         'Transport routes, stops and bus fees', 'Admission enquiries with follow-ups'],
   array['classes'], array['school'], false, 62),
  ('School Pro', 'school-pro', 'Everything, plus accounts, staff salary and WhatsApp broadcasts', 1799.00, 17990.00,
   array['Everything in School', 'Accounts & GST: fees go into the books', 'Teacher attendance and salary',
         'Bulk WhatsApp to all parents (credits extra)', 'Admission campaigns and referral offers'],
   array['classes', 'accounting', 'attendance', 'bulk_whatsapp', 'loyalty', 'campaigns'], array['school'], true, 63)
) v(name, slug, tagline, monthly_price, yearly_price, features, modules, categories, is_popular, sort)
where not exists (select 1 from public.packages p where p.slug = v.slug);

-- ---------------------------------------------------------------- tables
create table if not exists public.sc_years (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 30),     -- "2026-27"
  starts      date not null,
  ends        date not null,
  current     boolean not null default false,
  created_at  timestamptz not null default now(),
  check (ends > starts),
  unique (business_id, name)
);
create unique index if not exists sc_years_current on public.sc_years (business_id) where current;

alter table public.cl_batches add column if not exists year_id uuid references public.sc_years(id) on delete set null;
alter table public.cl_batches add column if not exists class_name text not null default '';   -- "Class 5"; '' = coaching batch
alter table public.cl_batches add column if not exists section text not null default '';      -- "A"
create index if not exists cl_batches_year on public.cl_batches (year_id, class_name);

alter table public.cl_enrolments add column if not exists roll_no int;

alter table public.cl_students add column if not exists gender text not null default '';
alter table public.cl_students add column if not exists blood_group text not null default '';
alter table public.cl_students add column if not exists father_name text not null default '';
alter table public.cl_students add column if not exists mother_name text not null default '';
alter table public.cl_students add column if not exists photo_url text not null default '';

alter table public.cl_settings add column if not exists classes text[] not null default
  '{Nursery,LKG,UKG,"Class 1","Class 2","Class 3","Class 4","Class 5","Class 6","Class 7","Class 8","Class 9","Class 10","Class 11","Class 12"}';
alter table public.cl_settings add column if not exists late_fee numeric(12,2) not null default 0 check (late_fee >= 0);
alter table public.cl_settings add column if not exists late_after int not null default 10 check (late_after between 0 and 90);
alter table public.cl_settings add column if not exists online_pay boolean not null default false;
alter table public.cl_settings add column if not exists school jsonb not null default '{}';   -- board, affiliation_no, school_code, principal, terms
alter table public.cl_settings add column if not exists grades jsonb not null default
  '[{"min":91,"g":"A1"},{"min":81,"g":"A2"},{"min":71,"g":"B1"},{"min":61,"g":"B2"},{"min":51,"g":"C1"},{"min":41,"g":"C2"},{"min":33,"g":"D"},{"min":0,"g":"E"}]';

create table if not exists public.sc_fee_heads (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  year_id     uuid not null references public.sc_years(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 60),   -- Tuition fee, Annual charges, Exam fee
  amount      numeric(12,2) not null check (amount >= 0),                     -- per instalment
  months      int[] not null default '{}',                                    -- calendar months an instalment falls due; {} = once a year
  classes     text[] not null default '{}',                                   -- {} = every class
  active      boolean not null default true,
  sort        int not null default 0,
  created_at  timestamptz not null default now(),
  check (months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}'::int[])
);
create index if not exists sc_fee_heads_year on public.sc_fee_heads (year_id, active);

create table if not exists public.sc_concessions (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  student_id  uuid not null references public.cl_students(id) on delete cascade,
  head_name   text not null default '',                 -- '' = every fee head (matched by name so it carries to next year)
  kind        text not null default 'pct' check (kind in ('pct', 'amt')),
  value       numeric(12,2) not null check (value > 0),
  reason      text not null default '',                  -- Sibling, Staff ward, Merit, RTE
  created_at  timestamptz not null default now(),
  check (kind = 'amt' or value <= 100),
  unique (student_id, head_name)
);

alter table public.cl_fees add column if not exists head_id uuid references public.sc_fee_heads(id) on delete set null;
create unique index if not exists cl_fees_head_once on public.cl_fees (student_id, head_id, period) where head_id is not null;
create unique index if not exists cl_fees_tl_once on public.cl_fees (student_id, period) where period like 'T:%' or period like 'L:%';

create table if not exists public.sc_routes (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id) on delete cascade,
  name         text not null check (length(trim(name)) between 1 and 60),
  vehicle_no   text not null default '',
  driver_name  text not null default '',
  driver_phone text not null default '',
  stops        jsonb not null default '[]',                -- [{name, time, fee}] fee per month for that stop
  months       int[] not null default '{4,5,6,7,8,9,10,11,12,1,2,3}',
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  check (jsonb_typeof(stops) = 'array'),
  check (months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}'::int[])
);

create table if not exists public.sc_transport (
  student_id  uuid primary key references public.cl_students(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  route_id    uuid not null references public.sc_routes(id) on delete cascade,
  stop        text not null default '',
  fee         numeric(12,2) not null default 0 check (fee >= 0),   -- per month
  starts      date not null default current_date,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists sc_transport_route on public.sc_transport (route_id, active);

create table if not exists public.sc_posts (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  kind        text not null default 'homework' check (kind in ('homework', 'circular')),
  batch_ids   uuid[] not null default '{}',                -- sections; {} = whole school
  subject     text not null default '',
  title       text not null check (length(trim(title)) between 1 and 120),
  body        text not null default '' check (length(body) <= 4000),
  due_date    date,
  created_by  uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists sc_posts_biz on public.sc_posts (business_id, created_at desc);

alter table public.cl_tests add column if not exists term text not null default '';   -- "Term 1", "Half yearly"; '' = class test only

create table if not exists public.sc_remarks (
  student_id  uuid not null references public.cl_students(id) on delete cascade,
  year_id     uuid not null references public.sc_years(id) on delete cascade,
  term        text not null,
  business_id uuid not null references public.businesses(id) on delete cascade,
  remark      text not null default '' check (length(remark) <= 400),
  primary key (student_id, year_id, term)
);

create table if not exists public.sc_certs (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  student_id  uuid not null references public.cl_students(id) on delete cascade,
  kind        text not null check (kind in ('tc', 'bonafide', 'character')),
  cert_no     int not null,
  issued_on   date not null default current_date,
  data        jsonb not null default '{}',                 -- what was printed (class, reason, conduct, dates…)
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  unique (business_id, kind, cert_no)
);

-- online fee payments started from the parent link (school's own Razorpay account)
create table if not exists public.sc_online (
  gw_order    text primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  student_id  uuid not null references public.cl_students(id) on delete cascade,
  amount      numeric(12,2) not null check (amount > 0),
  status      text not null default 'created' check (status in ('created', 'paid')),
  payment_id  uuid references public.cl_payments(id) on delete set null,
  created_at  timestamptz not null default now()
);

alter table public.cl_payments add column if not exists gw_payment text;
create unique index if not exists cl_payments_gw on public.cl_payments (gw_payment) where gw_payment is not null;
alter table public.cl_payments drop constraint if exists cl_payments_mode_check;
alter table public.cl_payments add constraint cl_payments_mode_check check (mode in ('cash', 'upi', 'card', 'bank', 'cheque', 'online'));

-- ---------------------------------------------------------------- row security
do $$ declare t text; begin
  foreach t in array array['sc_years', 'sc_fee_heads', 'sc_concessions', 'sc_routes', 'sc_transport', 'sc_posts', 'sc_remarks', 'sc_certs', 'sc_online'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists sc_read on public.%I', t);
    execute format('drop policy if exists sc_write on public.%I', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
  -- front desk reads and edits these directly
  foreach t in array array['sc_years', 'sc_routes', 'sc_transport', 'sc_posts', 'sc_remarks'] loop
    execute format('create policy sc_read on public.%I for select using (public.cl_read(business_id))', t);
    execute format('create policy sc_write on public.%I for all using (public.cl_can(business_id)) with check (public.cl_can(business_id))', t);
  end loop;
  -- money rules: read by the front desk, changed only with the fees permission
  foreach t in array array['sc_fee_heads', 'sc_concessions'] loop
    execute format('create policy sc_read on public.%I for select using (public.cl_read(business_id))', t);
    execute format('create policy sc_write on public.%I for all using (public.cl_fees_ok(business_id)) with check (public.cl_fees_ok(business_id))', t);
  end loop;
  -- certificates are numbered by sc_cert_issue; online orders by the sc-pay function
  execute 'create policy sc_read on public.sc_certs for select using (public.cl_read(business_id))';
  execute 'create policy sc_read on public.sc_online for select using (public.cl_fees_ok(business_id))';
  execute 'revoke insert, update, delete on public.sc_certs, public.sc_online from authenticated';
end $$;
grant select, insert, update, delete on public.sc_years, public.sc_routes, public.sc_transport, public.sc_posts, public.sc_remarks, public.sc_fee_heads, public.sc_concessions to authenticated;
grant select on public.sc_certs, public.sc_online to authenticated;

-- a row may only point at things of the same school
create or replace function public.sc_same_biz() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'sc_transport' then
    if not exists (select 1 from public.cl_students where id = new.student_id and business_id = new.business_id)
       or not exists (select 1 from public.sc_routes where id = new.route_id and business_id = new.business_id) then raise exception 'Not allowed'; end if;
  elsif tg_table_name in ('sc_concessions', 'sc_remarks') then
    if not exists (select 1 from public.cl_students where id = new.student_id and business_id = new.business_id) then raise exception 'Not allowed'; end if;
    if tg_table_name = 'sc_remarks' then
      if not exists (select 1 from public.sc_years where id = new.year_id and business_id = new.business_id) then raise exception 'Not allowed'; end if;
    end if;
  elsif tg_table_name = 'sc_fee_heads' then
    if not exists (select 1 from public.sc_years where id = new.year_id and business_id = new.business_id) then raise exception 'Not allowed'; end if;
  elsif tg_table_name = 'sc_posts' then
    if exists (select 1 from unnest(new.batch_ids) x where not exists (select 1 from public.cl_batches where id = x and business_id = new.business_id)) then raise exception 'Not allowed'; end if;
  elsif tg_table_name = 'cl_batches' then
    if new.year_id is not null and not exists (select 1 from public.sc_years where id = new.year_id and business_id = new.business_id) then raise exception 'Not allowed'; end if;
  end if;
  return new;
end $$;
do $$ declare t text; begin
  foreach t in array array['sc_transport', 'sc_concessions', 'sc_remarks', 'sc_fee_heads', 'sc_posts', 'cl_batches'] loop
    execute format('drop trigger if exists sc_same_biz on public.%I', t);
    execute format('create trigger sc_same_biz before insert or update on public.%I for each row execute function public.sc_same_biz()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- fee run (school part)
-- the date an instalment for calendar month m falls due inside an academic year
create or replace function public.sc_month_date(y public.sc_years, m int, dd int) returns date language sql immutable as $$
  select make_date(extract(year from y.starts)::int + case when m < extract(month from y.starts)::int then 1 else 0 end, m, least(dd, 28))
$$;

create or replace function public.sc_fees_run_internal(b uuid) returns int
language plpgsql security definer set search_path = public as $$
declare y public.sc_years; dd int; lf numeric; la int; r record; h record; d date; disc numeric; n int := 0; m int; tm date;
begin
  select * into y from public.sc_years where business_id = b and current;
  if not found then return 0; end if;
  select coalesce(s.due_day, 5), coalesce(s.late_fee, 0), coalesce(s.late_after, 10) into dd, lf, la from public.cl_settings s where s.business_id = b;
  dd := coalesce(dd, 5); lf := coalesce(lf, 0); la := coalesce(la, 10);
  tm := date_trunc('month', current_date)::date;

  -- 1. fee heads, for each student in a section of the current year
  for r in select distinct on (s.id) s.id sid, bt.id bid, bt.class_name, en.starts
             from public.cl_students s join public.cl_enrolments en on en.student_id = s.id and en.active
             join public.cl_batches bt on bt.id = en.batch_id and bt.year_id = y.id and bt.class_name <> ''
            where s.business_id = b and s.status = 'active' order by s.id, en.created_at desc loop
    for h in select * from public.sc_fee_heads where year_id = y.id and active and (classes = '{}' or r.class_name = any(classes)) loop
      for m in select unnest(case when h.months = '{}' then array[extract(month from greatest(y.starts, r.starts))::int] else h.months end) loop
        d := public.sc_month_date(y, m, dd);
        if h.months = '{}' then d := greatest(y.starts, r.starts); end if;
        continue when date_trunc('month', d) > tm or d > y.ends;
        continue when h.months <> '{}' and date_trunc('month', d) < date_trunc('month', r.starts);   -- joined later
        select coalesce(sum(case when c.kind = 'pct' then h.amount * c.value / 100 else c.value end), 0) into disc
          from public.sc_concessions c where c.student_id = r.sid and (c.head_name = '' or lower(c.head_name) = lower(h.name));
        insert into public.cl_fees (business_id, student_id, batch_id, head_id, period, title, amount, discount, due_date)
        values (b, r.sid, r.bid, h.id, 'H:' || h.id || ':' || case when h.months = '{}' then 'year' else to_char(d, 'YYYY-MM') end,
                h.name || case when h.months = '{}' then ' ' || y.name else ' · ' || to_char(d, 'Mon YYYY') end,
                h.amount, least(h.amount, round(disc, 2)), d)
        on conflict do nothing;
        if found then n := n + 1; end if;
      end loop;
    end loop;
  end loop;

  -- 2. transport, every month of the route's months from when the student started
  for r in select t.*, rt.name rname, rt.months from public.sc_transport t join public.sc_routes rt on rt.id = t.route_id and rt.active
             join public.cl_students s on s.id = t.student_id and s.status = 'active'
            where t.business_id = b and t.active and t.fee > 0 loop
    for m in select unnest(r.months) loop
      d := public.sc_month_date(y, m, dd);
      continue when date_trunc('month', d) > tm or date_trunc('month', d) < date_trunc('month', greatest(r.starts, y.starts)) or d > y.ends;
      insert into public.cl_fees (business_id, student_id, period, title, amount, due_date)
      values (b, r.student_id, 'T:' || to_char(d, 'YYYY-MM'), 'Transport · ' || r.rname || ' · ' || to_char(d, 'Mon YYYY'), r.fee, d)
      on conflict do nothing;
      if found then n := n + 1; end if;
    end loop;
  end loop;

  -- 3. late fee, once per overdue school fee
  if lf > 0 then
    for r in select f.* from public.cl_fees f where f.business_id = b and f.status in ('due', 'partial')
               and (f.head_id is not null or f.period like 'T:%') and f.due_date + la < current_date
               and f.created_at::date + la < current_date loop   -- not on old instalments raised just now (school started mid-year)
      insert into public.cl_fees (business_id, student_id, batch_id, period, title, amount, due_date)
      values (b, r.student_id, r.batch_id, 'L:' || r.id, 'Late fee · ' || r.title, lf, current_date)
      on conflict do nothing;
      if found then n := n + 1; end if;
    end loop;
  end if;
  return n;
end $$;
revoke execute on function public.sc_fees_run_internal(uuid) from public, anon, authenticated;

-- the coaching fee run now also raises school fees (body unchanged except the last line)
create or replace function public.cl_fees_run_internal(b uuid) returns int
language plpgsql security definer set search_path = public as $$
declare dd int; e record; m date; n int := 0; key text;
begin
  select coalesce((select due_day from public.cl_settings where business_id = b), 5) into dd;
  for e in select en.*, bt.name bname, bt.fee_cycle from public.cl_enrolments en join public.cl_batches bt on bt.id = en.batch_id
            join public.cl_students s on s.id = en.student_id
           where en.business_id = b and en.active and bt.active and s.status = 'active' and en.fee_amount > 0 loop
    if e.fee_cycle = 'one_time' then
      insert into public.cl_fees (business_id, student_id, batch_id, period, title, amount, due_date)
      values (b, e.student_id, e.batch_id, 'once', e.bname || ' fee', e.fee_amount, e.starts) on conflict do nothing;
      if found then n := n + 1; end if;
      continue;
    end if;
    m := date_trunc('month', greatest(e.starts, current_date - interval '6 months'))::date;
    while m <= date_trunc('month', current_date)::date and (e.ends is null or m <= e.ends) loop
      if e.fee_cycle = 'monthly' or ((extract(year from m)::int - extract(year from e.starts)::int) * 12 + extract(month from m)::int - extract(month from e.starts)::int) % 3 = 0 then
        key := to_char(m, 'YYYY-MM');
        insert into public.cl_fees (business_id, student_id, batch_id, period, title, amount, due_date)
        values (b, e.student_id, e.batch_id, key, e.bname || ' · ' || to_char(m, 'Mon YYYY') || case when e.fee_cycle = 'quarterly' then ' (3 months)' else '' end,
                e.fee_amount, greatest(e.starts, m + (dd - 1))) on conflict do nothing;
        if found then n := n + 1; end if;
      end if;
      m := (m + interval '1 month')::date;
    end loop;
  end loop;
  return n + public.sc_fees_run_internal(b);
end $$;
revoke execute on function public.cl_fees_run_internal(uuid) from public, anon, authenticated;

-- nightly run also covers schools with only transport / fee heads (no batch fees)
create or replace function public.cl_fees_all() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select distinct business_id from public.cl_enrolments where active
           union select business_id from public.sc_years where current loop
    begin n := n + public.cl_fees_run_internal(r.business_id); exception when others then raise warning 'cl_fees_all %: %', r.business_id, sqlerrm; end;
  end loop;
  return n;
end $$;
revoke execute on function public.cl_fees_all() from public, anon, authenticated;

-- ---------------------------------------------------------------- settings
create or replace function public.sc_settings_save(p_business uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cls text[];
begin
  if not public.cl_can(p_business) or not public.has_perm(p_business, 'settings') then raise exception 'Only the owner can change school settings'; end if;
  insert into public.cl_settings (business_id) values (p_business) on conflict do nothing;
  if p ? 'classes' then
    select array_agg(x order by o) into cls from (select trim(v) x, o from jsonb_array_elements_text(p->'classes') with ordinality j(v, o)) z where x <> '';
    if coalesce(array_length(cls, 1), 0) < 1 then raise exception 'Add at least one class'; end if;
    if (select count(distinct lower(x)) from unnest(cls) x) <> array_length(cls, 1) then raise exception 'Each class name must be different'; end if;
    update public.cl_settings set classes = cls where business_id = p_business;
  end if;
  if p ? 'late_fee' then update public.cl_settings set late_fee = greatest(0, coalesce((p->>'late_fee')::numeric, 0)) where business_id = p_business; end if;
  if p ? 'late_after' then update public.cl_settings set late_after = least(90, greatest(0, coalesce((p->>'late_after')::int, 10))) where business_id = p_business; end if;
  if p ? 'online_pay' then
    if (p->>'online_pay')::boolean and not exists (select 1 from public.fd_keys where business_id = p_business and provider = 'razorpay' and key_secret <> '') then
      raise exception 'Add your Razorpay keys first'; end if;
    update public.cl_settings set online_pay = (p->>'online_pay')::boolean where business_id = p_business;
  end if;
  if p ? 'school' and jsonb_typeof(p->'school') = 'object' then update public.cl_settings set school = p->'school' where business_id = p_business; end if;
  if p ? 'grades' and jsonb_typeof(p->'grades') = 'array' then update public.cl_settings set grades = p->'grades' where business_id = p_business; end if;
  update public.cl_settings set updated_at = now() where business_id = p_business;
end $$;

-- is the school's Razorpay key saved? (the key itself is never sent back)
create or replace function public.sc_gateway(p_business uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when public.cl_fees_ok(p_business) then jsonb_build_object(
    'razorpay', exists (select 1 from public.fd_keys where business_id = p_business and provider = 'razorpay' and key_secret <> ''),
    'key_id', (select left(key_id, 12) from public.fd_keys where business_id = p_business and provider = 'razorpay')) else null end
$$;

-- ---------------------------------------------------------------- academic year & promotion
create or replace function public.sc_year_save(p_business uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid; s date := (p->>'starts')::date; e date := (p->>'ends')::date;
begin
  if not public.cl_can(p_business) or not public.has_perm(p_business, 'settings') then raise exception 'Only the owner can set the academic year'; end if;
  if coalesce(trim(p->>'name'), '') = '' or s is null or e is null or e <= s then raise exception 'Give the year a name, a start and an end date'; end if;
  insert into public.cl_settings (business_id) values (p_business) on conflict do nothing;
  if p->>'id' is not null then
    update public.sc_years set name = trim(p->>'name'), starts = s, ends = e where id = (p->>'id')::uuid and business_id = p_business returning id into v;
    if v is null then raise exception 'Not allowed'; end if;
  else
    insert into public.sc_years (business_id, name, starts, ends) values (p_business, trim(p->>'name'), s, e) returning id into v;
  end if;
  if coalesce((p->>'current')::boolean, not exists (select 1 from public.sc_years where business_id = p_business and current)) then
    update public.sc_years set current = false where business_id = p_business and current and id <> v;
    update public.sc_years set current = true where id = v;
  end if;
  return v;
end $$;

-- Add sections to a class in the current year ("Class 5", {A,B,C})
create or replace function public.sc_sections_add(p_business uuid, p_class text, p_sections text[], p_teacher text default '') returns int
language plpgsql security definer set search_path = public as $$
declare y uuid; s text; n int := 0;
begin
  if not public.cl_can(p_business) then raise exception 'Not allowed'; end if;
  select id into y from public.sc_years where business_id = p_business and current;
  if y is null then raise exception 'Set the academic year first'; end if;
  if coalesce(trim(p_class), '') = '' then raise exception 'Choose the class'; end if;
  foreach s in array coalesce(nullif(p_sections, '{}'), '{""}') loop
    s := upper(trim(s));
    continue when exists (select 1 from public.cl_batches where year_id = y and class_name = trim(p_class) and section = s);
    insert into public.cl_batches (business_id, name, year_id, class_name, section, teacher, days, fee_amount, fee_cycle)
    values (p_business, trim(p_class) || case when s <> '' then ' - ' || s else '' end, y, trim(p_class), s, coalesce(trim(p_teacher), ''), '{1,2,3,4,5,6}', 0, 'monthly');
    n := n + 1;
  end loop;
  return n;
end $$;

-- Move every student up one class into a new academic year.
--   p_new: {name, starts, ends}; p_hold: students who repeat the class; the last class passes out (status 'left').
--   Fee heads are copied to the new year; sections are created as needed.
create or replace function public.sc_promote(p_business uuid, p_new jsonb, p_hold uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare old public.sc_years; ny uuid; cls text[]; r record; nxt text; tgt uuid; moved int := 0; held int := 0; passed int := 0; i int;
begin
  if not public.cl_can(p_business) or not public.has_perm(p_business, 'settings') then raise exception 'Only the owner can promote students'; end if;
  select * into old from public.sc_years where business_id = p_business and current;
  if not found then raise exception 'There is no current academic year'; end if;
  if exists (select 1 from public.sc_years where business_id = p_business and name = trim(p_new->>'name')) then raise exception 'Year % already exists', p_new->>'name'; end if;
  select classes into cls from public.cl_settings where business_id = p_business;
  ny := public.sc_year_save(p_business, p_new || '{"current": true}');

  insert into public.sc_fee_heads (business_id, year_id, name, amount, months, classes, active, sort)
  select business_id, ny, name, amount, months, classes, active, sort from public.sc_fee_heads where year_id = old.id and active;

  for r in select en.id eid, en.student_id, bt.class_name, bt.section, bt.teacher, bt.days, bt.start_time, bt.end_time, bt.room
             from public.cl_enrolments en join public.cl_batches bt on bt.id = en.batch_id
             join public.cl_students s on s.id = en.student_id and s.status = 'active'
            where bt.year_id = old.id and bt.class_name <> '' and en.active loop
    update public.cl_enrolments set active = false, ends = old.ends where id = r.eid;
    if r.student_id = any(coalesce(p_hold, '{}')) then nxt := r.class_name; held := held + 1;
    else
      i := array_position(cls, r.class_name);
      nxt := case when i is null then r.class_name when i < array_length(cls, 1) then cls[i + 1] else null end;
      if nxt is null then update public.cl_students set status = 'left' where id = r.student_id; passed := passed + 1; continue; end if;
      moved := moved + 1;
    end if;
    select id into tgt from public.cl_batches where year_id = ny and class_name = nxt and section = r.section;
    if tgt is null then
      insert into public.cl_batches (business_id, name, year_id, class_name, section, teacher, room, days, start_time, end_time, fee_amount, fee_cycle)
      values (p_business, nxt || case when r.section <> '' then ' - ' || r.section else '' end, ny, nxt, r.section,
              case when nxt = r.class_name then r.teacher else '' end, r.room, r.days, r.start_time, r.end_time, 0, 'monthly') returning id into tgt;
    end if;
    insert into public.cl_enrolments (business_id, student_id, batch_id, fee_amount, starts)
    values (p_business, r.student_id, tgt, 0, (p_new->>'starts')::date)
    on conflict (student_id, batch_id) do update set active = true, ends = null, starts = excluded.starts;
  end loop;
  update public.cl_batches set active = false where year_id = old.id;
  return jsonb_build_object('year_id', ny, 'promoted', moved, 'repeating', held, 'passed_out', passed);
end $$;

-- ---------------------------------------------------------------- report cards
create or replace function public.sc_grade(b uuid, pct numeric) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select g->>'g' from public.cl_settings s, jsonb_array_elements(s.grades) g
                    where s.business_id = b and pct >= (g->>'min')::numeric order by (g->>'min')::numeric desc limit 1), '')
$$;

create or replace function public.sc_card_data(p_student uuid, p_year uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  with y as (select * from public.sc_years where id = coalesce(p_year, (select yy.id from public.sc_years yy join public.cl_students s on s.business_id = yy.business_id where s.id = p_student and yy.current))),
  st as (select s.* from public.cl_students s where s.id = p_student),
  sec as (select bt.* from public.cl_enrolments en join public.cl_batches bt on bt.id = en.batch_id, y
           where en.student_id = p_student and bt.year_id = y.id and bt.class_name <> '' order by en.active desc, en.created_at desc limit 1),
  mk as (select t.term, coalesce(nullif(t.subject, ''), t.name) subject, t.id test_id, t.max_marks, m.marks, m.absent
           from public.cl_tests t join public.cl_marks m on m.test_id = t.id and m.student_id = p_student
           join public.cl_batches bt on bt.id = t.batch_id, y
          where bt.year_id = y.id and t.term <> ''),
  terms as (select term, min(t.test_date) d from public.cl_tests t join public.cl_marks m on m.test_id = t.id and m.student_id = p_student
             join public.cl_batches bt on bt.id = t.batch_id, y where bt.year_id = y.id and t.term <> '' group by term)
  select jsonb_build_object(
    'year', (select jsonb_build_object('id', id, 'name', name, 'starts', starts, 'ends', ends) from y),
    'class', (select jsonb_build_object('name', name, 'class_name', class_name, 'section', section, 'teacher', teacher) from sec),
    'roll_no', (select en.roll_no from public.cl_enrolments en join sec on sec.id = en.batch_id where en.student_id = p_student),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('term', tr.term,
        'subjects', (select jsonb_agg(jsonb_build_object('subject', subject, 'marks', got, 'max', mx, 'pct', pct, 'grade', public.sc_grade(st.business_id, pct)) order by subject)
                       from (select subject, sum(coalesce(marks, 0)) got, sum(max_marks) mx, round(100 * sum(coalesce(marks, 0)) / nullif(sum(max_marks), 0), 1) pct
                               from mk where mk.term = tr.term group by subject) z, st),
        'total', (select sum(coalesce(marks, 0)) from mk where mk.term = tr.term), 'max', (select sum(max_marks) from mk where mk.term = tr.term),
        'pct', (select round(100 * sum(coalesce(marks, 0)) / nullif(sum(max_marks), 0), 1) from mk where mk.term = tr.term),
        'grade', (select public.sc_grade((select business_id from st), round(100 * sum(coalesce(mk.marks, 0)) / nullif(sum(mk.max_marks), 0), 1)) from mk where mk.term = tr.term),
        'rank', (select 1 + count(*) from (select m2.student_id, sum(coalesce(m2.marks, 0)) / nullif(sum(t2.max_marks), 0) p
                   from public.cl_tests t2 join public.cl_marks m2 on m2.test_id = t2.id join sec on sec.id = t2.batch_id
                  where t2.term = tr.term group by m2.student_id) o
                  where o.p > (select sum(coalesce(marks, 0)) / nullif(sum(max_marks), 0) from mk where mk.term = tr.term)),
        'of', (select count(distinct m2.student_id) from public.cl_tests t2 join public.cl_marks m2 on m2.test_id = t2.id join sec on sec.id = t2.batch_id where t2.term = tr.term),
        'remark', (select remark from public.sc_remarks r, y where r.student_id = p_student and r.year_id = y.id and r.term = tr.term)
      ) order by tr.d) from terms tr), '[]'),
    'attendance', (select jsonb_build_object('present', count(*) filter (where a.status in ('P', 'L')), 'days', count(*))
                     from public.cl_attendance a, y where a.student_id = p_student and a.day between y.starts and y.ends),
    'grades', (select s.grades from public.cl_settings s join st on st.business_id = s.business_id))
  from st
$$;
revoke execute on function public.sc_card_data(uuid, uuid) from public, anon, authenticated;

create or replace function public.sc_report_card(p_business uuid, p_student uuid, p_year uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.cl_read(p_business) or not exists (select 1 from public.cl_students where id = p_student and business_id = p_business) then raise exception 'Not allowed'; end if;
  if p_year is not null and not exists (select 1 from public.sc_years where id = p_year and business_id = p_business) then raise exception 'Not allowed'; end if;
  return public.sc_card_data(p_student, p_year);
end $$;

-- ---------------------------------------------------------------- certificates
create or replace function public.sc_cert_issue(p_business uuid, p_student uuid, p_kind text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int; v public.sc_certs;
begin
  if not public.cl_can(p_business) or not exists (select 1 from public.cl_students where id = p_student and business_id = p_business) then raise exception 'Not allowed'; end if;
  if p_kind not in ('tc', 'bonafide', 'character') then raise exception 'Choose the certificate'; end if;
  if p_kind = 'tc' and not public.has_perm(p_business, 'settings') then raise exception 'Only the owner can issue a transfer certificate'; end if;
  perform pg_advisory_xact_lock(hashtext('sc_cert' || p_business || p_kind));
  n := coalesce((select max(cert_no) from public.sc_certs where business_id = p_business and kind = p_kind), 0) + 1;
  insert into public.sc_certs (business_id, student_id, kind, cert_no, issued_on, data, created_by)
  values (p_business, p_student, p_kind, n, coalesce((p->>'issued_on')::date, current_date), coalesce(p, '{}'), auth.uid()) returning * into v;
  if p_kind = 'tc' then
    update public.cl_students set status = 'left' where id = p_student;
    update public.cl_enrolments set active = false, ends = coalesce((p->>'left_on')::date, current_date) where student_id = p_student and active;
    update public.sc_transport set active = false where student_id = p_student;
  end if;
  return to_jsonb(v);
end $$;

-- ---------------------------------------------------------------- parent link (extra school data next to cl_report)
create or replace function public.sc_parent(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'school', (select (exists (select 1 from public.sc_years where business_id = s.business_id))),
    'online_pay', coalesce((select cs.online_pay from public.cl_settings cs where cs.business_id = s.business_id), false)
                  and exists (select 1 from public.fd_keys k where k.business_id = s.business_id and k.provider = 'razorpay' and k.key_secret <> ''),
    'card', public.sc_card_data(s.id, null),
    'posts', coalesce((select jsonb_agg(jsonb_build_object('kind', p.kind, 'subject', p.subject, 'title', p.title, 'body', p.body, 'due', p.due_date, 'at', p.created_at) order by p.created_at desc)
              from (select * from public.sc_posts p where p.business_id = s.business_id and p.created_at > now() - interval '45 days'
                      and (p.batch_ids = '{}' or p.batch_ids && (select array_agg(batch_id) from public.cl_enrolments where student_id = s.id and active))
                     order by p.created_at desc limit 40) p), '[]'),
    'transport', (select jsonb_build_object('route', r.name, 'stop', t.stop, 'fee', t.fee, 'vehicle', r.vehicle_no, 'driver', r.driver_name, 'driver_phone', r.driver_phone,
                     'time', (select x->>'time' from jsonb_array_elements(r.stops) x where x->>'name' = t.stop limit 1))
                    from public.sc_transport t join public.sc_routes r on r.id = t.route_id where t.student_id = s.id and t.active))
  from public.cl_students s where s.token = p_token and length(p_token) >= 16
$$;
grant execute on function public.sc_parent(text) to anon, authenticated;

-- ---------------------------------------------------------------- online fee payment (called by the sc-pay function only)
create or replace function public.sc_online_start(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.cl_students; due numeric;
begin
  select * into s from public.cl_students where token = p_token and length(p_token) >= 16;
  if not found then raise exception 'Link not found'; end if;
  if not coalesce((select online_pay from public.cl_settings where business_id = s.business_id), false) then raise exception 'Online payment is off for this school'; end if;
  select coalesce(sum(amount - discount - paid), 0) into due from public.cl_fees where student_id = s.id and status in ('due', 'partial');
  return jsonb_build_object('student_id', s.id, 'business_id', s.business_id, 'name', s.name, 'phone', s.parent_phone, 'due', due,
    'school', (select name from public.businesses where id = s.business_id));
end $$;
revoke execute on function public.sc_online_start(text) from public, anon, authenticated;

-- Book a captured online payment against the oldest dues. Safe to call twice for the same payment.
create or replace function public.sc_online_paid(p_gw_order text, p_gw_payment text, p_paise bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.sc_online; left_ numeric; f record; take numeric; alloc jsonb := '[]'; rno int; v uuid; amt numeric;
begin
  select * into o from public.sc_online where gw_order = p_gw_order for update;
  if not found then raise exception 'Unknown order'; end if;
  if o.status = 'paid' then return jsonb_build_object('ok', true, 'payment_id', o.payment_id, 'again', true); end if;
  amt := round(p_paise / 100.0, 2);
  if amt < o.amount then raise exception 'Paid amount is less than the order'; end if;
  left_ := amt;
  for f in select * from public.cl_fees where student_id = o.student_id and status in ('due', 'partial') order by due_date, created_at for update loop
    exit when left_ <= 0;
    take := least(left_, f.amount - f.discount - f.paid);
    if take <= 0 then continue; end if;
    update public.cl_fees set paid = paid + take, status = case when paid + take >= amount - discount then 'paid' else 'partial' end where id = f.id;
    alloc := alloc || jsonb_build_object('fee_id', f.id, 'title', f.title, 'amount', take);
    left_ := left_ - take;
  end loop;
  perform pg_advisory_xact_lock(hashtext('cl_rcpt' || o.business_id));
  rno := coalesce((select max(receipt_no) from public.cl_payments where business_id = o.business_id), 0) + 1;
  insert into public.cl_payments (business_id, student_id, receipt_no, amount, mode, allocations, note, paid_on, gw_payment)
  values (o.business_id, o.student_id, rno, amt, 'online', alloc, case when left_ > 0 then 'Advance ₹' || left_ || ' (no dues left)' else 'Paid online' end, current_date, p_gw_payment)
  returning id into v;
  update public.sc_online set status = 'paid', payment_id = v where gw_order = p_gw_order;
  return jsonb_build_object('ok', true, 'payment_id', v, 'receipt_no', rno, 'amount', amt);
end $$;
revoke execute on function public.sc_online_paid(text, text, bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------- grants
do $$ declare f text; begin
  foreach f in array array['sc_settings_save(uuid,jsonb)', 'sc_gateway(uuid)', 'sc_year_save(uuid,jsonb)', 'sc_sections_add(uuid,text,text[],text)',
                           'sc_promote(uuid,jsonb,uuid[])', 'sc_report_card(uuid,uuid,uuid)', 'sc_cert_issue(uuid,uuid,text,jsonb)', 'sc_grade(uuid,numeric)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
