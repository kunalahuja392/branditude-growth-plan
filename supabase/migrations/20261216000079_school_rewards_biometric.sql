-- 1. Advance-fee rewards for schools ("loyalty"): pay N months ahead → a % of the advance comes back as credit,
--    used up automatically on the next fee raised. Tiers editable per school (default 2 months 1%, 3 months 2% … 12 months 11%).
-- 2. Biometric attendance (early access): staff device codes, devices with a push key, import of device / software logs.
-- 3. Business type "College" (same school edition), and per-business early-access flags.

-- ---------------------------------------------------------------- college + early access
insert into public.categories (name, slug, icon, sort)
select 'College & Institute', 'college', '🎓', 74 where not exists (select 1 from public.categories where slug = 'college');
update public.modules set categories = array(select distinct x from unnest(categories || '{college}'::text[]) x) where key = 'classes';
update public.packages set categories = array(select distinct x from unnest(categories || '{college}'::text[]) x) where slug in ('school-basic', 'school-pro');

alter table public.businesses add column if not exists early_access text[] not null default '{}';   -- e.g. {biometric}

-- ---------------------------------------------------------------- advance-fee rewards
alter table public.cl_settings add column if not exists adv_on boolean not null default false;
alter table public.cl_settings add column if not exists adv_tiers jsonb not null default
  '[{"months":2,"pct":1},{"months":3,"pct":2},{"months":4,"pct":3},{"months":5,"pct":4},{"months":6,"pct":5},{"months":7,"pct":6},{"months":8,"pct":7},{"months":9,"pct":8},{"months":10,"pct":9},{"months":11,"pct":10},{"months":12,"pct":11}]';

create table if not exists public.sc_credits (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  student_id  uuid not null references public.cl_students(id) on delete cascade,
  amount      numeric(12,2) not null check (amount <> 0),          -- + earned, − used
  kind        text not null check (kind in ('earn', 'redeem', 'adjust')),
  fee_id      uuid references public.cl_fees(id) on delete set null,
  payment_id  uuid references public.cl_payments(id) on delete set null,
  note        text not null default '',
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now()
);
create index if not exists sc_credits_student on public.sc_credits (student_id, created_at);
alter table public.sc_credits enable row level security;
drop policy if exists sc_read on public.sc_credits;
create policy sc_read on public.sc_credits for select using (public.cl_read(business_id));
revoke all on public.sc_credits from anon;
revoke insert, update, delete on public.sc_credits from authenticated;
grant select on public.sc_credits to authenticated;

alter table public.sc_online add column if not exists months int not null default 0;

create or replace function public.sc_credit_balance(p_student uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0) from public.sc_credits where student_id = p_student
$$;
revoke execute on function public.sc_credit_balance(uuid) from public, anon;
grant execute on function public.sc_credit_balance(uuid) to authenticated;

-- reward % for paying n months ahead (highest tier not above n)
create or replace function public.sc_adv_pct(b uuid, n int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select (t->>'pct')::numeric from public.cl_settings s, jsonb_array_elements(s.adv_tiers) t
                    where s.business_id = b and s.adv_on and (t->>'months')::int <= n order by (t->>'months')::int desc limit 1), 0)
$$;

-- Raise one student's fee-head and transport instalments up to the month of p_upto (idempotent).
-- New fees use up any advance-reward credit first.
create or replace function public.sc_raise_student(b uuid, y public.sc_years, p_sid uuid, p_upto date, dd int) returns int
language plpgsql security definer set search_path = public as $$
declare r record; h record; t record; d date; disc numeric; n int := 0; m int; fid uuid; bal numeric; use numeric; amt numeric;
begin
  select s.id sid, bt.id bid, bt.class_name, en.starts into r
    from public.cl_students s join public.cl_enrolments en on en.student_id = s.id and en.active
    join public.cl_batches bt on bt.id = en.batch_id and bt.year_id = y.id and bt.class_name <> ''
   where s.id = p_sid and s.business_id = b and s.status = 'active' order by en.created_at desc limit 1;
  if found then
    for h in select * from public.sc_fee_heads where year_id = y.id and active and (classes = '{}' or r.class_name = any(classes)) loop
      for m in select unnest(case when h.months = '{}' then array[0] else h.months end) loop
        d := case when h.months = '{}' then greatest(y.starts, r.starts) else public.sc_month_date(y, m, dd) end;
        continue when date_trunc('month', d) > date_trunc('month', p_upto) or d > y.ends;
        continue when h.months <> '{}' and date_trunc('month', d) < date_trunc('month', r.starts);   -- joined later
        select coalesce(sum(case when c.kind = 'pct' then h.amount * c.value / 100 else c.value end), 0) into disc
          from public.sc_concessions c where c.student_id = p_sid and (c.head_name = '' or lower(c.head_name) = lower(h.name));
        fid := null;
        insert into public.cl_fees (business_id, student_id, batch_id, head_id, period, title, amount, discount, due_date)
        values (b, p_sid, r.bid, h.id, 'H:' || h.id || ':' || case when h.months = '{}' then 'year' else to_char(d, 'YYYY-MM') end,
                h.name || case when h.months = '{}' then ' ' || y.name else ' · ' || to_char(d, 'Mon YYYY') end,
                h.amount, least(h.amount, round(disc, 2)), d)
        on conflict do nothing returning id into fid;
        if fid is not null then n := n + 1; end if;
      end loop;
    end loop;
  end if;
  for t in select tr.*, rt.name rname, rt.months from public.sc_transport tr join public.sc_routes rt on rt.id = tr.route_id and rt.active
            join public.cl_students s on s.id = tr.student_id and s.status = 'active'
           where tr.student_id = p_sid and tr.business_id = b and tr.active and tr.fee > 0 loop
    for m in select unnest(t.months) loop
      d := public.sc_month_date(y, m, dd);
      continue when date_trunc('month', d) > date_trunc('month', p_upto) or date_trunc('month', d) < date_trunc('month', greatest(t.starts, y.starts)) or d > y.ends;
      insert into public.cl_fees (business_id, student_id, period, title, amount, due_date)
      values (b, p_sid, 'T:' || to_char(d, 'YYYY-MM'), 'Transport · ' || t.rname || ' · ' || to_char(d, 'Mon YYYY'), t.fee, d)
      on conflict do nothing;
      if found then n := n + 1; end if;
    end loop;
  end loop;
  -- use reward credit on unpaid fees, oldest first
  bal := public.sc_credit_balance(p_sid);
  if bal > 0 then
    for t in select * from public.cl_fees where student_id = p_sid and status in ('due', 'partial') and amount - discount - paid > 0 order by due_date, created_at for update loop
      exit when bal <= 0;
      use := least(bal, t.amount - t.discount - t.paid);
      update public.cl_fees set discount = discount + use, status = case when paid >= amount - (discount + use) then 'paid' else status end where id = t.id;
      insert into public.sc_credits (business_id, student_id, amount, kind, fee_id, note) values (b, p_sid, -use, 'redeem', t.id, 'Used on ' || t.title);
      bal := bal - use;
    end loop;
  end if;
  return n;
end $$;
revoke execute on function public.sc_raise_student(uuid, public.sc_years, uuid, date, int) from public, anon, authenticated;

create or replace function public.sc_fees_run_internal(b uuid) returns int
language plpgsql security definer set search_path = public as $$
declare y public.sc_years; dd int; lf numeric; la int; r record; n int := 0;
begin
  select * into y from public.sc_years where business_id = b and current;
  if not found then return 0; end if;
  select coalesce(s.due_day, 5), coalesce(s.late_fee, 0), coalesce(s.late_after, 10) into dd, lf, la from public.cl_settings s where s.business_id = b;
  dd := coalesce(dd, 5); lf := coalesce(lf, 0); la := coalesce(la, 10);
  for r in select distinct s.id from public.cl_students s
            where s.business_id = b and s.status = 'active'
              and (exists (select 1 from public.cl_enrolments en join public.cl_batches bt on bt.id = en.batch_id and bt.year_id = y.id where en.student_id = s.id and en.active)
                   or exists (select 1 from public.sc_transport t where t.student_id = s.id and t.active)) loop
    n := n + public.sc_raise_student(b, y, r.id, current_date, dd);
  end loop;
  if lf > 0 then
    for r in select f.* from public.cl_fees f where f.business_id = b and f.status in ('due', 'partial')
               and (f.head_id is not null or f.period like 'T:%') and f.due_date + la < current_date
               and f.created_at::date + la < current_date loop
      insert into public.cl_fees (business_id, student_id, batch_id, period, title, amount, due_date)
      values (b, r.student_id, r.batch_id, 'L:' || r.id, 'Late fee · ' || r.title, lf, current_date)
      on conflict do nothing;
      if found then n := n + 1; end if;
    end loop;
  end if;
  return n;
end $$;
revoke execute on function public.sc_fees_run_internal(uuid) from public, anon, authenticated;

-- What paying n months ahead looks like (nothing is saved)
create or replace function public.sc_advance_calc(b uuid, p_sid uuid, n int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare y public.sc_years; dd int; v_due numeric; v_adv numeric; v_items jsonb; pct numeric; upto date;
begin
  select * into y from public.sc_years where business_id = b and current;
  if not found then raise exception 'Set the academic year first'; end if;
  if n < 1 or n > 12 then raise exception 'Choose 1 to 12 months'; end if;
  dd := coalesce((select due_day from public.cl_settings where business_id = b), 5);
  upto := (date_trunc('month', current_date) + make_interval(months => n))::date;
  begin
    perform public.sc_raise_student(b, y, p_sid, upto, dd);
    select coalesce(sum(amount - discount - paid) filter (where due_date < date_trunc('month', current_date) + interval '1 month'), 0),
           coalesce(sum(amount - discount - paid) filter (where due_date >= date_trunc('month', current_date) + interval '1 month'), 0),
           coalesce(jsonb_agg(jsonb_build_object('title', title, 'due', amount - discount - paid, 'due_date', due_date) order by due_date), '[]')
      into v_due, v_adv, v_items from public.cl_fees where student_id = p_sid and status in ('due', 'partial');
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  pct := public.sc_adv_pct(b, n);
  return jsonb_build_object('months', n, 'due_now', v_due, 'advance', v_adv, 'total', v_due + v_adv, 'pct', pct,
    'reward', round(v_adv * pct / 100, 0), 'items', v_items, 'credit', public.sc_credit_balance(p_sid));
end $$;
revoke execute on function public.sc_advance_calc(uuid, uuid, int) from public, anon, authenticated;

create or replace function public.sc_advance_quote(p_business uuid, p_student uuid, p_months int) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.cl_fees_ok(p_business) or not exists (select 1 from public.cl_students where id = p_student and business_id = p_business) then raise exception 'Not allowed'; end if;
  return public.sc_advance_calc(p_business, p_student, p_months);
end $$;

-- book the reward for an advance payment
create or replace function public.sc_adv_reward(b uuid, p_sid uuid, n int, p_adv numeric, p_payment uuid) returns numeric
language plpgsql security definer set search_path = public as $$
declare pct numeric := public.sc_adv_pct(b, n); rw numeric := round(coalesce(p_adv, 0) * pct / 100, 0);
begin
  if rw > 0 then
    insert into public.sc_credits (business_id, student_id, amount, kind, payment_id, note, created_by)
    values (b, p_sid, rw, 'earn', p_payment, n || ' months paid in advance · ' || pct || '% back', auth.uid());
  end if;
  return rw;
end $$;
revoke execute on function public.sc_adv_reward(uuid, uuid, int, numeric, uuid) from public, anon, authenticated;

-- Take fees for n months ahead at the counter: raises the coming instalments, receipts everything due, credits the reward
create or replace function public.sc_advance_pay(p_business uuid, p_student uuid, p_months int, p_mode text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare y public.sc_years; dd int; q jsonb; r jsonb; rw numeric;
begin
  if not public.cl_fees_ok(p_business) or not exists (select 1 from public.cl_students where id = p_student and business_id = p_business) then raise exception 'Not allowed'; end if;
  if not coalesce((select adv_on from public.cl_settings where business_id = p_business), false) then raise exception 'Turn on advance fee rewards first'; end if;
  q := public.sc_advance_calc(p_business, p_student, p_months);
  if (q->>'advance')::numeric <= 0 then raise exception 'There are no fees in the next % months to pay in advance', p_months; end if;
  select * into y from public.sc_years where business_id = p_business and current;
  dd := coalesce((select due_day from public.cl_settings where business_id = p_business), 5);
  perform public.sc_raise_student(p_business, y, p_student, (date_trunc('month', current_date) + make_interval(months => p_months))::date, dd);
  r := public.cl_pay(p_business, p_student, (select sum(amount - discount - paid) from public.cl_fees where student_id = p_student and status in ('due', 'partial')),
                     p_mode, null, coalesce(nullif(p_note, ''), 'Advance for ' || p_months || ' months'));
  rw := public.sc_adv_reward(p_business, p_student, p_months, (q->>'advance')::numeric, (r->>'id')::uuid);
  return r || jsonb_build_object('advance', q->'advance', 'pct', public.sc_adv_pct(p_business, p_months), 'reward', rw);
end $$;

-- manual credit change by the owner (e.g. correction)
create or replace function public.sc_credit_adjust(p_business uuid, p_student uuid, p_amount numeric, p_note text) returns numeric
language plpgsql security definer set search_path = public as $$
begin
  if not public.cl_fees_ok(p_business) or not public.has_perm(p_business, 'settings') or not exists (select 1 from public.cl_students where id = p_student and business_id = p_business) then raise exception 'Only the owner can change credit'; end if;
  if coalesce(p_amount, 0) = 0 then raise exception 'Enter an amount'; end if;
  if public.sc_credit_balance(p_student) + p_amount < 0 then raise exception 'Credit can''t go below zero'; end if;
  insert into public.sc_credits (business_id, student_id, amount, kind, note, created_by) values (p_business, p_student, round(p_amount, 2), 'adjust', left(coalesce(p_note, ''), 200), auth.uid());
  return public.sc_credit_balance(p_student);
end $$;

-- settings: reward on/off and tiers
create or replace function public.sc_settings_save(p_business uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cls text[]; tiers jsonb;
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
  if p ? 'adv_on' then update public.cl_settings set adv_on = coalesce((p->>'adv_on')::boolean, false) where business_id = p_business; end if;
  if p ? 'adv_tiers' then
    if jsonb_typeof(p->'adv_tiers') <> 'array' then raise exception 'Tiers must be a list'; end if;
    select coalesce(jsonb_agg(jsonb_build_object('months', mo, 'pct', pc) order by mo), '[]') into tiers
      from (select distinct on ((t->>'months')::int) (t->>'months')::int mo, round((t->>'pct')::numeric, 2) pc from jsonb_array_elements(p->'adv_tiers') t
             where nullif(t->>'months', '') is not null and nullif(t->>'pct', '') is not null) z;
    if exists (select 1 from jsonb_array_elements(tiers) t where (t->>'months')::int not between 1 and 12 or (t->>'pct')::numeric not between 0 and 50) then
      raise exception 'Months must be 1 to 12 and the reward 0 to 50%%'; end if;
    update public.cl_settings set adv_tiers = tiers where business_id = p_business;
  end if;
  update public.cl_settings set updated_at = now() where business_id = p_business;
end $$;

-- ---------------------------------------------------------------- online: advance from the parent link
drop function if exists public.sc_online_start(text);
create or replace function public.sc_online_start(p_token text, p_months int default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.cl_students; due numeric; q jsonb;
begin
  select * into s from public.cl_students where token = p_token and length(p_token) >= 16;
  if not found then raise exception 'Link not found'; end if;
  if not coalesce((select online_pay from public.cl_settings where business_id = s.business_id), false) then raise exception 'Online payment is off for this school'; end if;
  select coalesce(sum(amount - discount - paid), 0) into due from public.cl_fees where student_id = s.id and status in ('due', 'partial');
  if coalesce(p_months, 0) > 0 then
    if not coalesce((select adv_on from public.cl_settings where business_id = s.business_id), false) then raise exception 'Advance payment is off for this school'; end if;
    q := public.sc_advance_calc(s.business_id, s.id, p_months);
    due := (q->>'total')::numeric;
  end if;
  return jsonb_build_object('student_id', s.id, 'business_id', s.business_id, 'name', s.name, 'phone', s.parent_phone, 'due', due, 'months', coalesce(p_months, 0),
    'school', (select name from public.businesses where id = s.business_id));
end $$;
revoke execute on function public.sc_online_start(text, int) from public, anon, authenticated;

create or replace function public.sc_online_paid(p_gw_order text, p_gw_payment text, p_paise bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.sc_online; left_ numeric; f record; take numeric; alloc jsonb := '[]'; rno int; v uuid; amt numeric; y public.sc_years; q jsonb; rw numeric := 0;
begin
  select * into o from public.sc_online where gw_order = p_gw_order for update;
  if not found then raise exception 'Unknown order'; end if;
  if o.status = 'paid' then return jsonb_build_object('ok', true, 'payment_id', o.payment_id, 'again', true); end if;
  amt := round(p_paise / 100.0, 2);
  if amt < o.amount then raise exception 'Paid amount is less than the order'; end if;
  if o.months > 0 then
    q := public.sc_advance_calc(o.business_id, o.student_id, o.months);
    select * into y from public.sc_years where business_id = o.business_id and current;
    perform public.sc_raise_student(o.business_id, y, o.student_id, (date_trunc('month', current_date) + make_interval(months => o.months))::date,
                                    coalesce((select due_day from public.cl_settings where business_id = o.business_id), 5));
  end if;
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
  values (o.business_id, o.student_id, rno, amt, 'online', alloc,
          case when left_ > 0 then 'Advance ₹' || left_ || ' (no dues left)' when o.months > 0 then 'Paid online · ' || o.months || ' months in advance' else 'Paid online' end, current_date, p_gw_payment)
  returning id into v;
  if o.months > 0 then rw := public.sc_adv_reward(o.business_id, o.student_id, o.months, (q->>'advance')::numeric, v); end if;
  update public.sc_online set status = 'paid', payment_id = v where gw_order = p_gw_order;
  return jsonb_build_object('ok', true, 'payment_id', v, 'receipt_no', rno, 'amount', amt, 'reward', rw);
end $$;
revoke execute on function public.sc_online_paid(text, text, bigint) from public, anon, authenticated;

-- parent link: credit and advance offers (nothing is saved)
create or replace function public.sc_parent_adv(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.cl_students; st public.cl_settings; out jsonb := '[]'; t jsonb; q jsonb; last_adv numeric := 0;
begin
  select * into s from public.cl_students where token = p_token and length(p_token) >= 16;
  if not found then return null; end if;
  select * into st from public.cl_settings where business_id = s.business_id;
  if coalesce(st.adv_on, false) and exists (select 1 from public.sc_years where business_id = s.business_id and current) then
    for t in select * from jsonb_array_elements(st.adv_tiers) loop
      q := public.sc_advance_calc(s.business_id, s.id, (t->>'months')::int);
      -- skip options that add nothing (e.g. 12 months when only 3 are left in the year)
      if (q->>'advance')::numeric > last_adv then out := out || jsonb_build_object('months', q->'months', 'pct', q->'pct', 'total', q->'total', 'reward', q->'reward'); last_adv := (q->>'advance')::numeric; end if;
    end loop;
  end if;
  return jsonb_build_object('credit', public.sc_credit_balance(s.id), 'on', coalesce(st.adv_on, false), 'options', out,
    'history', coalesce((select jsonb_agg(jsonb_build_object('amount', amount, 'note', note, 'at', created_at) order by created_at desc)
                          from (select * from public.sc_credits where student_id = s.id order by created_at desc limit 10) c), '[]'));
end $$;
grant execute on function public.sc_parent_adv(text) to anon, authenticated;

-- ---------------------------------------------------------------- biometric attendance (early access)
alter table public.staff add column if not exists bio_code text not null default '';   -- user / employee ID on the device
create unique index if not exists staff_bio_code on public.staff (business_id, bio_code) where bio_code <> '';
grant select (bio_code) on public.staff to authenticated;   -- written only through bio_set_codes

create table if not exists public.bio_devices (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name        text not null default 'Biometric device',
  brand       text not null default '',          -- eSSL, ZKTeco, Realtime, Mantra, Matrix…
  serial_no   text not null default '',
  software    text not null default '',          -- eTimeTrackLite, BioTime, own…
  key_hash    text not null,
  key_hint    text not null default '',
  last_seen   timestamptz,
  punches     int not null default 0,
  created_at  timestamptz not null default now()
);
create table if not exists public.bio_punches (
  business_id uuid not null references public.businesses(id) on delete cascade,
  code        text not null,
  at          timestamptz not null,
  device_id   uuid references public.bio_devices(id) on delete set null,
  staff_id    uuid references public.staff(id) on delete set null,
  source      text not null default 'push',      -- push | import
  created_at  timestamptz not null default now(),
  primary key (business_id, code, at)
);
alter table public.bio_devices enable row level security;
alter table public.bio_punches enable row level security;
drop policy if exists bio_read on public.bio_devices; create policy bio_read on public.bio_devices for select using (public.is_staff() or public.has_perm(business_id, 'attendance'));
drop policy if exists bio_read on public.bio_punches; create policy bio_read on public.bio_punches for select using (public.is_staff() or public.has_perm(business_id, 'attendance'));
revoke all on public.bio_devices, public.bio_punches from anon;
revoke insert, update, delete on public.bio_devices, public.bio_punches from authenticated;
grant select on public.bio_punches to authenticated;
revoke select on public.bio_devices from authenticated;
grant select (id, business_id, name, brand, serial_no, software, key_hint, last_seen, punches, created_at) on public.bio_devices to authenticated;

create or replace function public.bio_ok(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (public.is_staff() or public.has_perm(b, 'attendance')) and (exists (select 1 from public.businesses where id = b and 'biometric' = any(early_access)) or public.is_staff())
$$;

-- punches [{code, at}] → raw log + day's first punch = in, last = out
create or replace function public.bio_ingest_internal(b uuid, p_device uuid, p jsonb, p_source text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x jsonb; c text; t timestamptz; sid uuid; d date; n_new int := 0; n_att int := 0; unk text[] := '{}'; a public.attendance;
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > 5000 then raise exception 'Send up to 5000 punches as a list'; end if;
  for x in select v from jsonb_array_elements(p) v order by (v->>'at') loop
    c := trim(coalesce(x->>'code', ''));
    begin t := (x->>'at')::timestamptz; exception when others then continue; end;
    continue when c = '' or t is null or t > now() + interval '1 day' or t < now() - interval '400 days';
    select id into sid from public.staff where business_id = b and bio_code = c and active;
    insert into public.bio_punches (business_id, code, at, device_id, staff_id, source) values (b, c, t, p_device, sid, p_source) on conflict do nothing;
    if not found then continue; end if;
    n_new := n_new + 1;
    if sid is null then if not c = any(unk) then unk := unk || c; end if; continue; end if;
    d := (t at time zone 'Asia/Kolkata')::date;
    select * into a from public.attendance where staff_id = sid and day = d;
    if a.id is null then
      insert into public.attendance (business_id, staff_id, day, check_in, source) values (b, sid, d, t, 'biometric');
    elsif a.check_in is null or t < a.check_in then
      update public.attendance set check_out = coalesce(check_out, case when check_in is not null and check_in - t > interval '2 minutes' then check_in end),
             check_in = t, source = 'biometric', updated_at = now() where id = a.id;
    elsif t - a.check_in > interval '2 minutes' and (a.check_out is null or t > a.check_out) then
      update public.attendance set check_out = t, updated_at = now() where id = a.id;
    end if;
    n_att := n_att + 1;
  end loop;
  if p_device is not null then update public.bio_devices set last_seen = now(), punches = punches + n_new where id = p_device; end if;
  return jsonb_build_object('received', jsonb_array_length(p), 'new', n_new, 'attendance', n_att, 'unknown_codes', to_jsonb(unk));
end $$;
revoke execute on function public.bio_ingest_internal(uuid, uuid, jsonb, text) from public, anon, authenticated;

-- owner imports a file exported from the device / its software
create or replace function public.bio_import(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.bio_ok(p_business) then raise exception 'Biometric attendance is not on for this business'; end if;
  return public.bio_ingest_internal(p_business, null, p, 'import');
end $$;

-- device / software pushes with its key (called by the bio-push function)
create or replace function public.bio_push(p_key text, p jsonb, p_serial text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare dv public.bio_devices;
begin
  select * into dv from public.bio_devices where key_hash = encode(digest(coalesce(p_key, ''), 'sha256'), 'hex');
  if not found then raise exception 'Unknown device key'; end if;
  if not exists (select 1 from public.businesses where id = dv.business_id and 'biometric' = any(early_access)) then raise exception 'Biometric attendance is not on for this business'; end if;
  if coalesce(p_serial, '') <> '' and dv.serial_no = '' then update public.bio_devices set serial_no = p_serial where id = dv.id; end if;
  return public.bio_ingest_internal(dv.business_id, dv.id, coalesce(p, '[]'), 'push');
end $$;
revoke execute on function public.bio_push(text, jsonb, text) from public, anon, authenticated;

create or replace function public.bio_device_add(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare k text := 'bio_' || encode(gen_random_bytes(18), 'hex'); v uuid;
begin
  if not public.bio_ok(p_business) or not (public.is_staff() or public.has_perm(p_business, 'settings')) then raise exception 'Only the owner can add a device'; end if;
  insert into public.bio_devices (business_id, name, brand, serial_no, software, key_hash, key_hint)
  values (p_business, coalesce(nullif(trim(p->>'name'), ''), 'Biometric device'), coalesce(trim(p->>'brand'), ''), coalesce(trim(p->>'serial_no'), ''), coalesce(trim(p->>'software'), ''),
          encode(digest(k, 'sha256'), 'hex'), right(k, 4)) returning id into v;
  return jsonb_build_object('id', v, 'key', k);
end $$;

create or replace function public.bio_device_del(p_business uuid, p_device uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.bio_ok(p_business) or not (public.is_staff() or public.has_perm(p_business, 'settings')) then raise exception 'Only the owner can remove a device'; end if;
  delete from public.bio_devices where id = p_device and business_id = p_business;
end $$;

create or replace function public.bio_set_codes(p_business uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if not public.bio_ok(p_business) then raise exception 'Not allowed'; end if;
  for x in select * from jsonb_array_elements(p) loop
    update public.staff set bio_code = trim(coalesce(x->>'code', '')) where id = (x->>'id')::uuid and business_id = p_business;
  end loop;
  -- earlier punches from these codes now count
  update public.bio_punches bp set staff_id = s.id from public.staff s where bp.business_id = p_business and bp.staff_id is null and s.business_id = p_business and s.bio_code = bp.code and s.bio_code <> '';
end $$;

do $$ declare f text; begin
  foreach f in array array['sc_advance_quote(uuid,uuid,int)', 'sc_advance_pay(uuid,uuid,int,text,text)', 'sc_credit_adjust(uuid,uuid,numeric,text)', 'sc_adv_pct(uuid,int)',
                           'bio_ok(uuid)', 'bio_import(uuid,jsonb)', 'bio_device_add(uuid,jsonb)', 'bio_device_del(uuid,uuid)', 'bio_set_codes(uuid,jsonb)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
