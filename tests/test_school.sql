-- School edition: academic year, sections, fee heads with instalments + concessions + transport + late fees, online payment booking,
-- term report cards, certificates, homework/circulars on the parent link, promotion, permissions.
-- Run after test_classes.sql:  psql -d bgp -f tests/test_school.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
create function pg_temp.backdate(b uuid) returns void language sql security definer as $$ update public.cl_fees set created_at = created_at - interval '20 days' where business_id = b $$;
grant execute on function pg_temp.backdate(uuid) to authenticated;
do $$ declare b uuid; begin
  select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update businesses set category_id = (select id from categories where slug = 'school') where id = b;
  delete from sc_online where business_id = b; delete from cl_payments where business_id = b; delete from sc_certs where business_id = b;
  delete from cl_students where business_id = b; delete from cl_batches where business_id = b; delete from sc_years where business_id = b;
  delete from sc_routes where business_id = b; delete from sc_posts where business_id = b; delete from cl_settings where business_id = b;
  -- front desk with "classes" only, accountant with classes + fees
  delete from business_members where user_id in ('00000000-0000-0000-0000-0000000c1a55', '00000000-0000-0000-0000-0000000c1a56');
  insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000c1a56', 'fees@example.test') on conflict do nothing;
  insert into business_members (business_id, user_id, role, perms) values (b, '00000000-0000-0000-0000-0000000c1a55', 'staff', '{classes}'), (b, '00000000-0000-0000-0000-0000000c1a56', 'staff', '{classes,c_fees}');
end $$;
select set_config('t.m0', (date_trunc('month', current_date) - interval '8 months')::date::text, false);

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; m0 date := current_setting('t.m0')::date; y uuid; c5a uuid; c5b uuid; c12 uuid;
  s1 uuid; s2 uuid; s3 uuid; n int; r jsonb; rt uuid; mo int := extract(month from m0)::int;
  mm int[]; late_expected int;
begin
  assert (select count(*) from categories where slug = 'school') = 1, 'school type';
  assert (select 'school' = any(categories) from modules where key = 'classes'), 'classes module for schools';
  y := sc_year_save(b, jsonb_build_object('name', '2026-27', 'starts', m0, 'ends', (m0 + interval '1 year' - interval '1 day')::date));
  assert (select current from sc_years where id = y), 'first year is current';
  perform sc_settings_save(b, '{"late_fee": 100, "late_after": 10}');
  n := sc_sections_add(b, 'Class 5', '{a,b}', 'Ms. Iyer');
  assert n = 2, 'two sections';
  assert sc_sections_add(b, 'Class 5', '{A}') = 0, 'no duplicate section';
  perform sc_sections_add(b, 'Class 12', '{}');
  select id into c5a from cl_batches where year_id = y and class_name = 'Class 5' and section = 'A';
  select id into c5b from cl_batches where year_id = y and class_name = 'Class 5' and section = 'B';
  select id into c12 from cl_batches where year_id = y and class_name = 'Class 12';
  assert (select name from cl_batches where id = c5a) = 'Class 5 - A' and (select name from cl_batches where id = c12) = 'Class 12', 'section names';

  insert into cl_students (business_id, name, parent_name, parent_phone, father_name, blood_group) values (b, 'Riya Sen', 'Amit Sen', '9822200011', 'Amit Sen', 'B+') returning id into s1;
  insert into cl_students (business_id, name, parent_phone) values (b, 'Kabir Sen', '9822200011') returning id into s2;
  insert into cl_students (business_id, name, parent_phone) values (b, 'Tara Das', '9822200013') returning id into s3;
  insert into cl_enrolments (business_id, student_id, batch_id, starts, roll_no) values (b, s1, c5a, m0, 1), (b, s2, c5a, (m0 + interval '7 months')::date, 2), (b, s3, c12, m0, 1);
  assert (select fee_amount from cl_enrolments where student_id = s1) = 0, 'no batch fee for school sections';

  -- fee structure: tuition quarterly, annual once, exam fee for class 5 only; sibling concession for Kabir
  mm := array[mo, ((mo + 2) % 12) + 1, ((mo + 5) % 12) + 1, ((mo + 8) % 12) + 1];
  insert into sc_fee_heads (business_id, year_id, name, amount, months) values (b, y, 'Tuition fee', 2000, mm), (b, y, 'Annual charges', 5000, '{}');
  insert into sc_fee_heads (business_id, year_id, name, amount, months, classes) values (b, y, 'Exam fee', 500, array[((mo + 4) % 12) + 1], '{Class 5}');
  insert into sc_concessions (business_id, student_id, head_name, kind, value, reason) values (b, s2, '', 'pct', 10, 'Sibling');
  -- transport for Riya from last month
  insert into sc_routes (business_id, name, vehicle_no, driver_name, driver_phone, stops) values (b, 'Route 1', 'MH12 AB 1234', 'Ramesh', '9822200099', '[{"name":"Baner","time":"07:10","fee":800}]') returning id into rt;
  insert into sc_transport (business_id, student_id, route_id, stop, fee, starts) values (b, s1, rt, 'Baner', 800, (m0 + interval '7 months')::date);

  n := cl_fees_run(b);
  -- Riya: tuition x3 (months 0,3,6), annual, exam (month 5), transport x2 = 7; Kabir (joined month 7): annual = 1; Tara (class 12): tuition x3 + annual = 4
  assert (select count(*) from cl_fees where business_id = b and period like 'L:%') = 0, 'no late fee on instalments raised today';
  perform pg_temp.backdate(b);   -- pretend they were raised 20 days ago
  n := cl_fees_run(b);
  late_expected := (select count(*) from cl_fees where business_id = b and period not like 'L:%' and due_date + 10 < current_date);
  assert (select count(*) from cl_fees where business_id = b and period not like 'L:%') = 12, 'school fees raised ' || (select count(*) from cl_fees where business_id = b and period not like 'L:%');
  assert (select count(*) from cl_fees where student_id = s1 and head_id is not null) = 5, 'riya head fees';
  assert (select count(*) from cl_fees where student_id = s1 and period like 'T:%') = 2, 'riya transport';
  assert (select count(*) from cl_fees where student_id = s3 and title like 'Exam%') = 0, 'exam fee only for class 5';
  assert (select discount from cl_fees where student_id = s2 and title like 'Annual%') = 500, 'sibling concession';
  assert (select count(*) from cl_fees where student_id = s2 and period not like 'L:%') = 1, 'kabir only annual (joined later)';
  assert late_expected > 0, 'some fees overdue';
  assert (select count(*) from cl_fees where business_id = b and period like 'L:%') = late_expected, 'late fees ' || late_expected;
  assert cl_fees_run(b) = 0, 'second run raises nothing';
  assert (select amount from cl_fees where business_id = b and period like 'L:%' limit 1) = 100 or late_expected = 0, 'late fee amount';

  -- cash payment against school fees
  r := cl_pay(b, s2, 4500, 'cash', array[(select id from cl_fees where student_id = s2 and title like 'Annual%')]);
  assert (select status from cl_fees where student_id = s2 and title like 'Annual%') = 'paid', 'annual paid';

  -- report card: term 1 maths + science
  insert into cl_tests (business_id, batch_id, name, subject, max_marks, term) values (b, c5a, 'Term 1 Maths', 'Maths', 100, 'Term 1'), (b, c5a, 'Term 1 Science', 'Science', 100, 'Term 1');
  insert into cl_marks (test_id, student_id, business_id, marks) select t.id, s1, b, case when t.subject = 'Maths' then 80 else 90 end from cl_tests t where t.batch_id = c5a;
  insert into cl_marks (test_id, student_id, business_id, marks) select t.id, s2, b, case when t.subject = 'Maths' then 60 else 70 end from cl_tests t where t.batch_id = c5a;
  insert into sc_remarks (student_id, year_id, term, business_id, remark) values (s1, y, 'Term 1', b, 'Excellent work');
  r := sc_report_card(b, s1);
  assert r->'class'->>'name' = 'Class 5 - A' and (r->>'roll_no')::int = 1, 'card class ' || r::text;
  assert (r->'terms'->0->>'pct')::numeric = 85 and r->'terms'->0->>'grade' = 'A2', 'term pct/grade ' || (r->'terms'->0)::text;
  assert (r->'terms'->0->>'rank')::int = 1 and (r->'terms'->0->>'of')::int = 2, 'rank';
  assert r->'terms'->0->>'remark' = 'Excellent work', 'remark';
  assert jsonb_array_length(r->'terms'->0->'subjects') = 2 and r->'terms'->0->'subjects'->0->>'grade' = 'B1', 'subject grade (Maths 80 = B1)';
  assert ((sc_report_card(b, s2))->'terms'->0->>'rank')::int = 2, 'second rank';

  -- homework for 5-A, circular for all, homework for 5-B
  insert into sc_posts (business_id, kind, batch_ids, subject, title, due_date) values (b, 'homework', array[c5a], 'Maths', 'Exercise 4.2', current_date + 1);
  insert into sc_posts (business_id, kind, title, body) values (b, 'circular', 'Annual day on Friday', 'Parents are invited');
  insert into sc_posts (business_id, kind, batch_ids, title) values (b, 'homework', array[c5b], 'Not for Riya');

  -- certificates
  r := sc_cert_issue(b, s1, 'bonafide', '{"purpose": "Passport"}');
  assert (r->>'cert_no')::int = 1, 'bonafide no 1';
  assert (sc_cert_issue(b, s2, 'bonafide'))->>'cert_no' = '2', 'bonafide no 2';
end $$;

-- online payment booking (sc-pay function role) — idempotent
reset role;
do $$ declare b uuid := current_setting('t.b')::uuid; s1 uuid; due numeric; r jsonb; begin
  select id into s1 from cl_students where business_id = b and name = 'Riya Sen';
  update cl_settings set online_pay = true where business_id = b;
  r := sc_online_start((select token from cl_students where id = s1));
  due := (r->>'due')::numeric; assert due > 0, 'riya owes';
  insert into sc_online (gw_order, business_id, student_id, amount) values ('order_T1', b, s1, 3000);
  r := sc_online_paid('order_T1', 'pay_T1', 300000);
  assert (select mode from cl_payments where gw_payment = 'pay_T1') = 'online', 'online receipt';
  assert (sc_online_paid('order_T1', 'pay_T1', 300000))->>'again' = 'true', 'second call no double booking';
  assert (select count(*) from cl_payments where gw_payment = 'pay_T1') = 1, 'one receipt';
  assert (select coalesce(sum(amount - discount - paid), 0) from cl_fees where student_id = s1 and status in ('due', 'partial')) = due - 3000, 'dues reduced';
  begin perform sc_online_paid('order_X', 'pay_X', 100); assert false, 'unknown order'; exception when raise_exception then null; end;
end $$;

-- parent link as anon
set role anon; select pg_temp.as_user(null);
do $$ declare r jsonb; begin
  select sc_parent(token) into r from (select token from cl_students where name = 'Riya Sen' and business_id = current_setting('t.b')::uuid) x;
  assert r is null, 'anon cannot read students table directly';
exception when insufficient_privilege then null; end $$;
reset role;
select set_config('t.tok', (select token from cl_students where name = 'Riya Sen' and business_id = current_setting('t.b')::uuid), false);
set role anon;
do $$ declare r jsonb := sc_parent(current_setting('t.tok')); begin
  assert (r->>'school')::boolean and (r->>'online_pay')::boolean is false, 'school, online pay needs keys ' || r::text;
  assert jsonb_array_length(r->'posts') = 2, 'own section + whole school posts ' || (r->'posts')::text;
  assert r->'transport'->>'route' = 'Route 1' and r->'transport'->>'time' = '07:10', 'transport';
  assert (r->'card'->'terms'->0->>'pct')::numeric = 85, 'card on parent link';
  begin perform 1 from sc_years; assert false, 'anon reads years'; exception when insufficient_privilege then null; end;
  begin perform sc_report_card(current_setting('t.b')::uuid, null); assert false; exception when insufficient_privilege then null; end;
end $$;

-- front desk: can read fee heads, can't change them, can't issue TC; accountant can change fee heads
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000c1a55');
do $$ declare b uuid := current_setting('t.b')::uuid; s3 uuid; begin
  select id into s3 from cl_students where business_id = b and name = 'Tara Das';
  assert (select count(*) from sc_fee_heads where business_id = b) = 3, 'desk reads fee heads';
  update sc_fee_heads set amount = 1 where business_id = b; assert not found, 'desk cannot change fee heads';
  assert (select count(*) from sc_fee_heads where business_id = b and amount = 1) = 0, 'unchanged';
  begin perform sc_cert_issue(b, s3, 'tc'); assert false, 'desk issued TC'; exception when raise_exception then null; end;
  begin perform sc_promote(b, '{"name":"x","starts":"2030-01-01","ends":"2030-12-31"}'); assert false; exception when raise_exception then null; end;
  begin perform sc_settings_save(b, '{"late_fee": 0}'); assert false; exception when raise_exception then null; end;
  insert into sc_posts (business_id, kind, title) values (b, 'homework', 'Desk can post');
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000c1a56');
do $$ declare b uuid := current_setting('t.b')::uuid; begin
  update sc_fee_heads set amount = 2100 where business_id = b and name = 'Tuition fee'; assert found, 'accountant changes fee heads';
end $$;

-- owner: TC, promotion to next year
select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; m0 date := current_setting('t.m0')::date; s1 uuid; s2 uuid; s3 uuid; r jsonb; ny uuid; begin
  select id into s1 from cl_students where business_id = b and name = 'Riya Sen';
  select id into s2 from cl_students where business_id = b and name = 'Kabir Sen';
  select id into s3 from cl_students where business_id = b and name = 'Tara Das';
  begin perform sc_online_paid('order_T1', 'pay_T1', 1); assert false, 'owner called internal'; exception when insufficient_privilege then null; end;
  r := sc_promote(b, jsonb_build_object('name', '2027-28', 'starts', (m0 + interval '1 year')::date, 'ends', (m0 + interval '2 years' - interval '1 day')::date), array[s2]);
  ny := (r->>'year_id')::uuid;
  assert (r->>'promoted')::int = 1 and (r->>'repeating')::int = 1 and (r->>'passed_out')::int = 1, 'promotion counts ' || r::text;
  assert (select current from sc_years where id = ny) and not (select current from sc_years where business_id = b and name = '2026-27'), 'new year current';
  assert exists (select 1 from cl_enrolments e join cl_batches bt on bt.id = e.batch_id where e.student_id = s1 and e.active and bt.year_id = ny and bt.class_name = 'Class 6' and bt.section = 'A'), 'riya in 6-A';
  assert exists (select 1 from cl_enrolments e join cl_batches bt on bt.id = e.batch_id where e.student_id = s2 and e.active and bt.year_id = ny and bt.class_name = 'Class 5' and bt.section = 'A'), 'kabir repeats 5-A';
  assert (select status from cl_students where id = s3) = 'left', 'class 12 passed out';
  assert (select count(*) from cl_enrolments where student_id = s1 and active) = 1, 'old enrolment closed';
  assert (select count(*) from sc_fee_heads where year_id = ny) = 3 and (select amount from sc_fee_heads where year_id = ny and name = 'Tuition fee') = 2100, 'heads copied';
  assert (select count(*) from cl_batches where business_id = b and year_id <> ny and active) = 0, 'old sections closed';
  -- old report card still readable by year
  assert ((sc_report_card(b, s1, (select id from sc_years where business_id = b and name = '2026-27')))->'terms'->0->>'pct')::numeric = 85, 'old year card';
  r := sc_cert_issue(b, s1, 'tc', '{"reason": "Moving city"}');
  assert (select status from cl_students where id = s1) = 'left' and not exists (select 1 from cl_enrolments where student_id = s1 and active), 'tc closes student';
  assert not (select active from sc_transport where student_id = s1), 'tc stops transport';
end $$;
reset role;
\echo SCHOOL TESTS PASSED
