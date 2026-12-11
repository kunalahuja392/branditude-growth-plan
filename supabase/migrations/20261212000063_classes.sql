-- Coaching & tuition classes (module "classes", business type "Coaching & Education")
-- Batches with timetable, students (parent's WhatsApp), enrolments, monthly / quarterly / one-time fees with receipts,
-- attendance per batch and day, enquiries with follow-ups, tests & marks, and a parent page (report card link).

-- ---------------------------------------------------------------- module, plans, permissions
insert into public.modules (key, name, blurb, icon, core, addon_price, sort, categories) values
  ('classes', 'Students, batches & fees',
   'Batches and timetable, admissions, monthly fees with receipts and WhatsApp reminders, attendance with absent alerts to parents, enquiries, tests and report cards',
   '🎓', false, null, 6, '{coaching-education}')
on conflict (key) do update set name = excluded.name, blurb = excluded.blurb, icon = excluded.icon, sort = excluded.sort, categories = excluded.categories;

insert into public.packages (name, slug, tagline, monthly_price, yearly_price, features, modules, categories, is_popular, sort)
select * from (values
  ('Coaching Classes', 'coaching-classes', 'Students, fees and attendance for your classes', 499.00, 4990.00,
   array['Batches and weekly timetable', 'Admissions with parent''s WhatsApp number', 'Monthly, quarterly or one-time fees, part payments, receipts',
         'Fee reminders to parents on WhatsApp in one tap', 'Attendance in a tap, absent alerts to parents', 'Enquiries with follow-up dates and demo classes',
         'Tests, marks, rank and a report-card link for parents', 'Review QR, feedback page and parent list'],
   array['classes'], array['coaching-education'], false, 60),
  ('Coaching Pro', 'coaching-pro', 'Everything, plus accounts, staff salary and WhatsApp offers', 899.00, 8990.00,
   array['Everything in Coaching Classes', 'Accounts & GST: fees go into the books', 'Teacher attendance and salary',
         'Bulk WhatsApp to parents (credits extra)', 'Referral offers and coupons'],
   array['classes', 'accounting', 'attendance', 'bulk_whatsapp', 'loyalty', 'campaigns'], array['coaching-education'], true, 61)
) v(name, slug, tagline, monthly_price, yearly_price, features, modules, categories, is_popular, sort)
where not exists (select 1 from public.packages p where p.slug = v.slug);

create or replace function public.perm_areas() returns text[] language sql immutable set search_path = public as $$
  select '{customers,reviews,whatsapp,menu,attendance,accounts,settings,gaming,g_sales,g_reports,g_stock,g_discount,classes,c_fees}'::text[]
$$;
create or replace function public.mod_area(m text) returns text language sql immutable set search_path = public as $$
  select case when m in ('menu') then 'menu' when m in ('attendance') then 'attendance' when m in ('accounting') then 'accounts'
              when m in ('bulk_whatsapp', 'campaigns') then 'whatsapp' when m in ('seo', 'google_replies') then 'reviews'
              when m in ('gaming', 'wa_billing') then 'gaming' when m in ('classes') then 'classes' else 'customers' end
$$;

create or replace function public.cl_can(b uuid) returns boolean
language sql stable security definer set search_path = public as $$ select public.can_use(b, 'classes') $$;
create or replace function public.cl_read(b uuid) returns boolean
language sql stable security definer set search_path = public as $$ select public.is_staff() or public.has_perm(b, 'classes') $$;
create or replace function public.cl_fees_ok(b uuid) returns boolean      -- collect fees, see money
language sql stable security definer set search_path = public as $$ select public.is_staff() or (public.cl_can(b) and public.has_perm(b, 'c_fees')) $$;
revoke execute on function public.cl_can(uuid), public.cl_read(uuid), public.cl_fees_ok(uuid) from public, anon;
grant execute on function public.cl_can(uuid), public.cl_read(uuid), public.cl_fees_ok(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- tables
create table if not exists public.cl_settings (
  business_id   uuid primary key references public.businesses(id) on delete cascade,
  due_day       int  not null default 5 check (due_day between 1 and 28),   -- monthly fees due on this day
  upi_id        text not null default '',
  receipt_note  text not null default '',
  updated_at    timestamptz not null default now()
);

create table if not exists public.cl_batches (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 80),
  subject     text not null default '',
  teacher     text not null default '',
  room        text not null default '',
  days        int[] not null default '{1,2,3,4,5}',      -- 0 = Sunday
  start_time  time,
  end_time    time,
  fee_amount  numeric(12,2) not null default 0 check (fee_amount >= 0),
  fee_cycle   text not null default 'monthly' check (fee_cycle in ('monthly', 'quarterly', 'one_time')),
  capacity    int check (capacity is null or capacity > 0),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create index if not exists cl_batches_biz on public.cl_batches (business_id, active);

create table if not exists public.cl_students (
  id            uuid primary key default gen_random_uuid(),
  business_id   uuid not null references public.businesses(id) on delete cascade,
  admission_no  int not null default 0,
  name          text not null check (length(trim(name)) between 1 and 100),
  grade         text not null default '',        -- e.g. "Class 10", "JEE 2027"
  school        text not null default '',
  dob           date,
  phone         text not null default '',        -- student's own number (optional)
  parent_name   text not null default '',
  parent_phone  text not null default '',        -- WhatsApp for reminders, alerts and the report card
  address       text not null default '',
  joined        date not null default current_date,
  status        text not null default 'active' check (status in ('active', 'paused', 'left')),
  notes         text not null default '',
  customer_id   uuid references public.customers(id) on delete set null,   -- parent in the customer list (broadcasts, reviews)
  token         text not null unique default encode(gen_random_bytes(12), 'hex'),
  created_at    timestamptz not null default now(),
  unique (business_id, admission_no)
);
create index if not exists cl_students_biz on public.cl_students (business_id, status);

create table if not exists public.cl_enrolments (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  student_id  uuid not null references public.cl_students(id) on delete cascade,
  batch_id    uuid not null references public.cl_batches(id) on delete cascade,
  fee_amount  numeric(12,2) not null default 0 check (fee_amount >= 0),   -- this student's fee for the batch (after any concession)
  starts      date not null default current_date,
  ends        date,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (student_id, batch_id)
);
create index if not exists cl_enrol_batch on public.cl_enrolments (batch_id, active);

create table if not exists public.cl_fees (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  student_id  uuid not null references public.cl_students(id) on delete cascade,
  batch_id    uuid references public.cl_batches(id) on delete set null,
  period      text not null default '',          -- 'YYYY-MM' for monthly, 'YYYY-MM' of the quarter's first month, 'once', or '' for extra fees
  title       text not null,
  amount      numeric(12,2) not null check (amount >= 0),
  discount    numeric(12,2) not null default 0 check (discount >= 0),
  paid        numeric(12,2) not null default 0,
  due_date    date not null default current_date,
  status      text not null default 'due' check (status in ('due', 'partial', 'paid', 'waived')),
  created_at  timestamptz not null default now()
);
create unique index if not exists cl_fees_once on public.cl_fees (student_id, batch_id, period) where batch_id is not null and period <> '';
create index if not exists cl_fees_biz on public.cl_fees (business_id, status, due_date);

create table if not exists public.cl_payments (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  student_id  uuid not null references public.cl_students(id) on delete cascade,
  receipt_no  int not null,
  amount      numeric(12,2) not null check (amount > 0),
  mode        text not null default 'cash' check (mode in ('cash', 'upi', 'card', 'bank')),
  allocations jsonb not null default '[]',        -- [{fee_id, title, amount}]
  note        text not null default '',
  paid_on     date not null default current_date,
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  unique (business_id, receipt_no)
);
create index if not exists cl_pay_biz on public.cl_payments (business_id, paid_on);

create table if not exists public.cl_attendance (
  business_id uuid not null references public.businesses(id) on delete cascade,
  batch_id    uuid not null references public.cl_batches(id) on delete cascade,
  student_id  uuid not null references public.cl_students(id) on delete cascade,
  day         date not null,
  status      text not null check (status in ('P', 'A', 'L', 'E')),   -- present, absent, late, leave
  marked_by   uuid references auth.users(id),
  marked_at   timestamptz not null default now(),
  primary key (batch_id, student_id, day)
);
create index if not exists cl_att_biz on public.cl_attendance (business_id, day);
create index if not exists cl_att_student on public.cl_attendance (student_id, day);

create table if not exists public.cl_enquiries (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id) on delete cascade,
  name         text not null check (length(trim(name)) between 1 and 100),
  phone        text not null default '',
  parent_name  text not null default '',
  grade        text not null default '',
  interest     text not null default '',          -- subject / batch they asked about
  source       text not null default 'walk_in' check (source in ('walk_in', 'call', 'whatsapp', 'instagram', 'google', 'referral', 'school', 'other')),
  status       text not null default 'new' check (status in ('new', 'follow_up', 'demo', 'joined', 'lost')),
  next_follow  date,
  demo_date    date,
  notes        text not null default '',
  student_id   uuid references public.cl_students(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists cl_enq_biz on public.cl_enquiries (business_id, status, next_follow);

create table if not exists public.cl_tests (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  batch_id    uuid not null references public.cl_batches(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 80),
  subject     text not null default '',
  test_date   date not null default current_date,
  max_marks   numeric(8,2) not null default 100 check (max_marks > 0),
  created_at  timestamptz not null default now()
);
create index if not exists cl_tests_batch on public.cl_tests (batch_id, test_date);

create table if not exists public.cl_marks (
  test_id    uuid not null references public.cl_tests(id) on delete cascade,
  student_id uuid not null references public.cl_students(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  marks      numeric(8,2),
  absent     boolean not null default false,
  remark     text not null default '',
  primary key (test_id, student_id)
);

-- ---------------------------------------------------------------- row security
do $$ declare t text; begin
  foreach t in array array['cl_settings', 'cl_batches', 'cl_students', 'cl_enrolments', 'cl_fees', 'cl_payments', 'cl_attendance', 'cl_enquiries', 'cl_tests', 'cl_marks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists cl_read on public.%I', t);
    execute format('drop policy if exists cl_write on public.%I', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
  -- front desk reads and edits these directly
  foreach t in array array['cl_batches', 'cl_students', 'cl_enrolments', 'cl_attendance', 'cl_enquiries', 'cl_tests', 'cl_marks'] loop
    execute format('create policy cl_read on public.%I for select using (public.cl_read(business_id))', t);
    execute format('create policy cl_write on public.%I for all using (public.cl_can(business_id)) with check (public.cl_can(business_id))', t);
  end loop;
  -- money: read with the fees permission, written only through the functions below
  foreach t in array array['cl_fees', 'cl_payments', 'cl_settings'] loop
    execute format('create policy cl_read on public.%I for select using (public.is_staff() or (public.cl_read(business_id) and public.has_perm(business_id, ''c_fees'')))', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
  end loop;
end $$;

-- admission numbers + parent in the customer list
create or replace function public.cl_student_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
declare cc text; cid uuid;
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('cl_adm' || new.business_id));
    if new.admission_no is null or new.admission_no <= 0 then
      new.admission_no := coalesce((select max(admission_no) from public.cl_students where business_id = new.business_id), 0) + 1;
    end if;
  end if;
  select country_code into cc from public.businesses where id = new.business_id;
  new.parent_phone := case when coalesce(trim(new.parent_phone), '') = '' then '' else public.norm_phone(new.parent_phone, cc) end;
  new.phone := case when coalesce(trim(new.phone), '') = '' then '' else public.norm_phone(new.phone, cc) end;
  if new.parent_phone <> '' and (tg_op = 'INSERT' or new.parent_phone is distinct from old.parent_phone or new.customer_id is null) then
    select id into cid from public.customers where business_id = new.business_id and phone = new.parent_phone;
    if cid is null then
      insert into public.customers (business_id, name, phone, tags)
      values (new.business_id, coalesce(nullif(trim(new.parent_name), ''), 'Parent of ' || split_part(trim(new.name), ' ', 1)), new.parent_phone, '{Parent}')
      returning id into cid;
    end if;
    new.customer_id := cid;
  end if;
  return new;
end $$;
drop trigger if exists cl_students_defaults on public.cl_students;
create trigger cl_students_defaults before insert or update on public.cl_students for each row execute function public.cl_student_defaults();

-- enrolments copy the batch fee when none is given
create or replace function public.cl_enrol_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and coalesce(new.fee_amount, 0) = 0 then select fee_amount into new.fee_amount from public.cl_batches where id = new.batch_id; end if;
  if not exists (select 1 from public.cl_batches where id = new.batch_id and business_id = new.business_id)
     or not exists (select 1 from public.cl_students where id = new.student_id and business_id = new.business_id) then raise exception 'Not allowed'; end if;
  return new;
end $$;
drop trigger if exists cl_enrol_defaults on public.cl_enrolments;
create trigger cl_enrol_defaults before insert or update on public.cl_enrolments for each row execute function public.cl_enrol_defaults();

-- attendance / marks rows must point at the same business
create or replace function public.cl_same_biz() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.cl_students where id = new.student_id and business_id = new.business_id) then raise exception 'Not allowed'; end if;
  if tg_table_name = 'cl_attendance' then
    if not exists (select 1 from public.cl_batches where id = (to_jsonb(new)->>'batch_id')::uuid and business_id = new.business_id) then raise exception 'Not allowed'; end if;
    new := jsonb_populate_record(new, jsonb_build_object('marked_by', auth.uid(), 'marked_at', now()));
  else
    if not exists (select 1 from public.cl_tests where id = (to_jsonb(new)->>'test_id')::uuid and business_id = new.business_id) then raise exception 'Not allowed'; end if;
  end if;
  return new;
end $$;
drop trigger if exists cl_att_same on public.cl_attendance;
create trigger cl_att_same before insert or update on public.cl_attendance for each row execute function public.cl_same_biz();
drop trigger if exists cl_marks_same on public.cl_marks;
create trigger cl_marks_same before insert or update on public.cl_marks for each row execute function public.cl_same_biz();
create or replace function public.cl_test_same() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.cl_batches where id = new.batch_id and business_id = new.business_id) then raise exception 'Not allowed'; end if;
  return new;
end $$;
drop trigger if exists cl_tests_same on public.cl_tests;
create trigger cl_tests_same before insert or update on public.cl_tests for each row execute function public.cl_test_same();
revoke execute on function public.cl_student_defaults(), public.cl_enrol_defaults(), public.cl_same_biz(), public.cl_test_same() from public, anon, authenticated;

-- ---------------------------------------------------------------- fees
create or replace function public.cl_fee_status(f public.cl_fees) returns text language sql immutable as $$
  select case when f.status = 'waived' then 'waived' when f.paid >= f.amount - f.discount then 'paid' when f.paid > 0 then 'partial' else 'due' end
$$;

-- Raise this month's (and missed months') fees for every active enrolment. Safe to run any number of times.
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
  return n;
end $$;
revoke execute on function public.cl_fees_run_internal(uuid) from public, anon, authenticated;

create or replace function public.cl_fees_run(p_business uuid) returns int
language plpgsql security definer set search_path = public as $$
begin
  if not public.cl_can(p_business) then return 0; end if;
  return public.cl_fees_run_internal(p_business);
end $$;

-- Extra fee (admission, books, exam, late fee…)
create or replace function public.cl_fee_add(p_business uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not public.cl_fees_ok(p_business) then raise exception 'You can''t change fees. Ask the owner.'; end if;
  if not exists (select 1 from public.cl_students where id = (p->>'student_id')::uuid and business_id = p_business) then raise exception 'Not allowed'; end if;
  if coalesce((p->>'amount')::numeric, 0) <= 0 then raise exception 'Enter the amount'; end if;
  insert into public.cl_fees (business_id, student_id, period, title, amount, due_date)
  values (p_business, (p->>'student_id')::uuid, '', left(coalesce(nullif(trim(p->>'title'), ''), 'Fee'), 80), (p->>'amount')::numeric, coalesce(nullif(p->>'due_date', '')::date, current_date))
  returning id into v;
  return v;
end $$;

-- Discount or waive one fee
create or replace function public.cl_fee_adjust(p_business uuid, p_fee uuid, p_discount numeric, p_waive boolean) returns void
language plpgsql security definer set search_path = public as $$
declare f public.cl_fees;
begin
  if not public.cl_fees_ok(p_business) then raise exception 'You can''t change fees. Ask the owner.'; end if;
  select * into f from public.cl_fees where id = p_fee and business_id = p_business for update;
  if not found then raise exception 'Fee not found'; end if;
  if coalesce(p_discount, 0) < 0 or coalesce(p_discount, 0) > f.amount then raise exception 'Discount can be 0 to ₹%', f.amount; end if;
  if coalesce(p_waive, false) and f.paid > 0 then raise exception 'Part of this fee is paid. Give a discount instead.'; end if;
  update public.cl_fees set discount = coalesce(p_discount, 0), status = case when p_waive then 'waived' else 'due' end where id = p_fee returning * into f;
  update public.cl_fees set status = public.cl_fee_status(f) where id = p_fee;
end $$;

-- Take a payment: goes to the fees picked (or the oldest due first). Returns the receipt.
create or replace function public.cl_pay(p_business uuid, p_student uuid, p_amount numeric, p_mode text, p_fees uuid[] default null, p_note text default '', p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare left_ numeric := round(coalesce(p_amount, 0), 2); f record; take numeric; alloc jsonb := '[]'; rno int; v uuid; open_ numeric;
begin
  if not public.cl_fees_ok(p_business) then raise exception 'You can''t take fees. Ask the owner.'; end if;
  if left_ <= 0 then raise exception 'Enter the amount received'; end if;
  if p_mode not in ('cash', 'upi', 'card', 'bank') then raise exception 'Choose how they paid'; end if;
  if not exists (select 1 from public.cl_students where id = p_student and business_id = p_business) then raise exception 'Not allowed'; end if;
  select coalesce(sum(amount - discount - paid), 0) into open_ from public.cl_fees where business_id = p_business and student_id = p_student and status in ('due', 'partial') and (p_fees is null or id = any(p_fees));
  if left_ > open_ + 0.004 then raise exception 'That''s more than what is due (₹%). Add the fee first.', open_; end if;
  for f in select * from public.cl_fees where business_id = p_business and student_id = p_student and status in ('due', 'partial') and (p_fees is null or id = any(p_fees))
           order by due_date, created_at for update loop
    exit when left_ <= 0;
    take := least(left_, f.amount - f.discount - f.paid);
    if take <= 0 then continue; end if;
    update public.cl_fees set paid = paid + take, status = case when paid + take >= amount - discount then 'paid' else 'partial' end where id = f.id;
    alloc := alloc || jsonb_build_object('fee_id', f.id, 'title', f.title, 'amount', take);
    left_ := left_ - take;
  end loop;
  perform pg_advisory_xact_lock(hashtext('cl_rcpt' || p_business));
  rno := coalesce((select max(receipt_no) from public.cl_payments where business_id = p_business), 0) + 1;
  insert into public.cl_payments (business_id, student_id, receipt_no, amount, mode, allocations, note, paid_on, created_by)
  values (p_business, p_student, rno, round(p_amount, 2), p_mode, alloc, left(coalesce(p_note, ''), 200), coalesce(p_date, current_date), auth.uid()) returning id into v;
  return jsonb_build_object('id', v, 'receipt_no', rno, 'amount', round(p_amount, 2), 'allocations', alloc,
    'still_due', (select coalesce(sum(amount - discount - paid), 0) from public.cl_fees where business_id = p_business and student_id = p_student and status in ('due', 'partial')));
end $$;

-- Undo a receipt (wrong amount / bounced): puts the money back on the fees
create or replace function public.cl_pay_cancel(p_business uuid, p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p public.cl_payments; a jsonb;
begin
  if not (public.is_staff() or (public.cl_fees_ok(p_business) and public.has_perm(p_business, 'settings'))) then raise exception 'Only the owner can cancel a receipt'; end if;
  select * into p from public.cl_payments where id = p_payment and business_id = p_business for update;
  if not found then raise exception 'Receipt not found'; end if;
  for a in select * from jsonb_array_elements(p.allocations) loop
    update public.cl_fees set paid = greatest(0, paid - (a->>'amount')::numeric) where id = (a->>'fee_id')::uuid;
    update public.cl_fees f set status = public.cl_fee_status(f) where id = (a->>'fee_id')::uuid;
  end loop;
  delete from public.cl_payments where id = p_payment;
end $$;

create or replace function public.cl_settings_save(p_business uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_staff() or (public.cl_can(p_business) and public.has_perm(p_business, 'settings'))) then raise exception 'Only the owner can change this'; end if;
  insert into public.cl_settings (business_id) values (p_business) on conflict do nothing;
  update public.cl_settings set due_day = greatest(1, least(28, coalesce((p->>'due_day')::int, due_day))), upi_id = left(trim(coalesce(p->>'upi_id', upi_id)), 80),
    receipt_note = left(coalesce(p->>'receipt_note', receipt_note), 300), updated_at = now() where business_id = p_business;
end $$;

-- ---------------------------------------------------------------- dashboard numbers
create or replace function public.cl_dashboard(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m0 date := date_trunc('month', current_date)::date; money boolean; v jsonb;
begin
  if not public.cl_read(p_business) then raise exception 'Not allowed'; end if;
  if public.cl_can(p_business) then perform public.cl_fees_run_internal(p_business); end if;
  money := public.is_staff() or public.has_perm(p_business, 'c_fees');
  v := jsonb_build_object(
    'students', (select count(*) from public.cl_students where business_id = p_business and status = 'active'),
    'new_this_month', (select count(*) from public.cl_students where business_id = p_business and joined >= m0),
    'batches', (select count(*) from public.cl_batches where business_id = p_business and active),
    'att_7d', (select round(100.0 * count(*) filter (where status in ('P', 'L')) / nullif(count(*) filter (where status <> 'E'), 0)) from public.cl_attendance where business_id = p_business and day > current_date - 7),
    'absent_today', coalesce((select jsonb_agg(jsonb_build_object('student_id', s.id, 'name', s.name, 'parent_phone', s.parent_phone, 'batch', b.name) order by s.name)
                     from public.cl_attendance a join public.cl_students s on s.id = a.student_id join public.cl_batches b on b.id = a.batch_id
                     where a.business_id = p_business and a.day = current_date and a.status = 'A'), '[]'),
    'enq_open', (select count(*) from public.cl_enquiries where business_id = p_business and status in ('new', 'follow_up', 'demo')),
    'enq_due', (select count(*) from public.cl_enquiries where business_id = p_business and status in ('new', 'follow_up', 'demo') and coalesce(next_follow, demo_date, created_at::date) <= current_date),
    'enq_month', (select count(*) from public.cl_enquiries where business_id = p_business and created_at >= m0),
    'joined_month', (select count(*) from public.cl_enquiries where business_id = p_business and status = 'joined' and updated_at >= m0),
    'birthdays', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'parent_phone', parent_phone, 'age', extract(year from age(current_date, dob))::int))
                  from public.cl_students where business_id = p_business and status = 'active' and to_char(dob, 'MM-DD') = to_char(current_date, 'MM-DD')), '[]'),
    'tests_upcoming', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'batch', b.name, 'date', t.test_date) order by t.test_date)
                       from public.cl_tests t join public.cl_batches b on b.id = t.batch_id where t.business_id = p_business and t.test_date between current_date and current_date + 7), '[]'));
  if money then
    v := v || jsonb_build_object(
      'collected_month', (select coalesce(sum(amount), 0) from public.cl_payments where business_id = p_business and paid_on >= m0),
      'collected_today', (select coalesce(sum(amount), 0) from public.cl_payments where business_id = p_business and paid_on = current_date),
      'due_total', (select coalesce(sum(amount - discount - paid), 0) from public.cl_fees where business_id = p_business and status in ('due', 'partial')),
      'overdue_total', (select coalesce(sum(amount - discount - paid), 0) from public.cl_fees where business_id = p_business and status in ('due', 'partial') and due_date < current_date),
      'overdue_students', (select count(distinct student_id) from public.cl_fees where business_id = p_business and status in ('due', 'partial') and due_date < current_date),
      'billed_month', (select coalesce(sum(amount - discount), 0) from public.cl_fees where business_id = p_business and status <> 'waived' and due_date >= m0 and due_date < m0 + interval '1 month'),
      'by_month', coalesce((select jsonb_agg(jsonb_build_object('m', k, 'amt', amt) order by k) from (select to_char(paid_on, 'YYYY-MM') k, sum(amount) amt from public.cl_payments
                    where business_id = p_business and paid_on >= (m0 - interval '5 months') group by 1) z), '[]'));
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- parent page (report card link, no login)
create or replace function public.cl_report(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'student', jsonb_build_object('name', s.name, 'grade', s.grade, 'admission_no', s.admission_no, 'joined', s.joined, 'status', s.status),
    'business', jsonb_build_object('name', b.name, 'phone', b.phone, 'city', b.city, 'address', b.address, 'slug', b.slug, 'google_review_link', b.google_review_link,
                                   'upi_id', (select upi_id from public.cl_settings where business_id = b.id)),
    'batches', coalesce((select jsonb_agg(jsonb_build_object('name', bt.name, 'subject', bt.subject, 'teacher', bt.teacher, 'days', bt.days, 'start', bt.start_time, 'end', bt.end_time) order by bt.start_time)
                 from public.cl_enrolments e join public.cl_batches bt on bt.id = e.batch_id where e.student_id = s.id and e.active and bt.active), '[]'),
    'attendance', (select jsonb_build_object('present', count(*) filter (where status in ('P', 'L')), 'absent', count(*) filter (where status = 'A'), 'late', count(*) filter (where status = 'L'),
                   'recent', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'status', status) order by day desc) from (select day, status from public.cl_attendance where student_id = s.id order by day desc limit 30) r), '[]'))
                   from public.cl_attendance where student_id = s.id and day > current_date - 90),
    'fees_due', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'due', amount - discount - paid, 'due_date', due_date) order by due_date)
                  from public.cl_fees where student_id = s.id and status in ('due', 'partial')), '[]'),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object('no', receipt_no, 'amount', amount, 'date', paid_on, 'mode', mode) order by paid_on desc)
                  from (select * from public.cl_payments where student_id = s.id order by paid_on desc limit 12) p), '[]'),
    'tests', coalesce((select jsonb_agg(x order by x->>'date' desc) from (
        select jsonb_build_object('name', t.name, 'subject', t.subject, 'date', t.test_date, 'max', t.max_marks, 'marks', mk.marks, 'absent', mk.absent, 'remark', mk.remark,
               'rank', (select count(*) + 1 from public.cl_marks o where o.test_id = t.id and o.marks > mk.marks),
               'of', (select count(*) from public.cl_marks o where o.test_id = t.id and o.marks is not null),
               'avg', (select round(avg(o.marks), 1) from public.cl_marks o where o.test_id = t.id and o.marks is not null)) x
        from public.cl_marks mk join public.cl_tests t on t.id = mk.test_id where mk.student_id = s.id order by t.test_date desc limit 20) z), '[]'))
  from public.cl_students s join public.businesses b on b.id = s.business_id
  where s.token = p_token and length(p_token) >= 16
$$;
grant execute on function public.cl_report(text) to anon, authenticated;

do $$ declare f text; begin
  foreach f in array array['cl_fees_run(uuid)', 'cl_fee_add(uuid,jsonb)', 'cl_fee_adjust(uuid,uuid,numeric,boolean)', 'cl_pay(uuid,uuid,numeric,text,uuid[],text,date)',
                           'cl_pay_cancel(uuid,uuid)', 'cl_settings_save(uuid,jsonb)', 'cl_dashboard(uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- staff who already have the "customers" area in a coaching business can use the classes front desk too
update public.business_members m set perms = array(select distinct x from unnest(m.perms || '{classes}'::text[]) x)
 where m.role = 'staff' and 'customers' = any(m.perms)
   and exists (select 1 from public.businesses b join public.categories c on c.id = b.category_id where b.id = m.business_id and c.slug = 'coaching-education');

-- nightly: raise monthly fees (02:20 IST = 20:50 UTC)
create or replace function public.cl_fees_all() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select distinct business_id from public.cl_enrolments where active loop
    begin n := n + public.cl_fees_run_internal(r.business_id); exception when others then raise warning 'cl_fees_all %: %', r.business_id, sqlerrm; end;
  end loop;
  return n;
end $$;
revoke execute on function public.cl_fees_all() from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'cl-fees-nightly';
    perform cron.schedule('cl-fees-nightly', '50 20 * * *', 'select public.cl_fees_all()');
  end if;
end $$;
