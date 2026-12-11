-- Coaching classes: admissions, fee runs (monthly / quarterly / one-time), payments & receipts, attendance, enquiries, tests, parent page, permissions.
-- Turns the Level Up Gaming test business into a coaching class. Run after test_gaming.sql:  psql -d bgp -f tests/test_classes.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin
  select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update businesses set package_id = null, category_id = (select id from categories where slug = 'coaching-education'),
         addon_modules = array(select distinct unnest(coalesce(addon_modules,'{}') || '{classes}')), status = 'active', subscription_ends = current_date + 30 where id = b;
  delete from cl_students where business_id = b; delete from cl_batches where business_id = b; delete from cl_enquiries where business_id = b; delete from cl_settings where business_id = b;
  delete from customers where business_id = b and phone in ('919822200001', '919822200002');
  -- a front-desk login with only "classes"
  insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000c1a55', 'desk@example.test') on conflict do nothing;
  delete from business_members where user_id = '00000000-0000-0000-0000-0000000c1a55';
  insert into business_members (business_id, user_id, role, perms) values (b, '00000000-0000-0000-0000-0000000c1a55', 'staff', '{classes}');
end $$;

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; bm uuid; bq uuid; bo uuid; s1 uuid; s2 uuid; r jsonb; n int; m2 date := (date_trunc('month', current_date) - interval '2 months')::date; begin
  assert cl_can(b), 'owner can use classes';
  insert into cl_batches (business_id, name, subject, teacher, days, start_time, end_time, fee_amount, fee_cycle) values
    (b, 'Class 10 Maths', 'Maths', 'Mr. Rao', '{1,3,5}', '17:00', '18:30', 1500, 'monthly') returning id into bm;
  insert into cl_batches (business_id, name, fee_amount, fee_cycle) values (b, 'JEE Physics', 4000, 'quarterly') returning id into bq;
  insert into cl_batches (business_id, name, fee_amount, fee_cycle) values (b, 'Crash course', 2000, 'one_time') returning id into bo;
  -- admission: number, parent in customer list, phones cleaned
  insert into cl_students (business_id, name, grade, parent_name, parent_phone, dob) values (b, 'Aarav Shah', 'Class 10', 'Neha Shah', '98222 00001', current_date - interval '15 years') returning id into s1;
  insert into cl_students (business_id, name, grade, parent_phone) values (b, 'Diya Patel', 'Class 10', '+91 98222-00002') returning id into s2;
  assert (select admission_no from cl_students where id = s1) = 1 and (select admission_no from cl_students where id = s2) = 2, 'admission numbers';
  assert (select parent_phone from cl_students where id = s2) = '919822200002', 'phone cleaned';
  assert exists (select 1 from customers c join cl_students s on s.customer_id = c.id where s.id = s1 and c.name = 'Neha Shah' and 'Parent' = any(c.tags)), 'parent added to customers';
  assert exists (select 1 from customers c join cl_students s on s.customer_id = c.id where s.id = s2 and c.name = 'Parent of Diya'), 'parent name fallback';
  -- enrolments: Aarav monthly + quarterly from 2 months ago, one-time today; Diya monthly with a concession
  insert into cl_enrolments (business_id, student_id, batch_id, starts) values (b, s1, bm, m2), (b, s1, bq, m2), (b, s1, bo, current_date);
  insert into cl_enrolments (business_id, student_id, batch_id, fee_amount, starts) values (b, s2, bm, 1200, current_date);
  assert (select fee_amount from cl_enrolments where student_id = s1 and batch_id = bm) = 1500, 'batch fee copied';
  n := cl_fees_run(b);
  assert n = 6, 'fees raised ' || n;   -- Aarav 3 monthly + 1 quarterly + 1 one-time, Diya 1
  assert (select count(*) from cl_fees where student_id = s1 and batch_id = bq) = 1, 'quarterly once in 3 months';
  assert (select amount from cl_fees where student_id = s2) = 1200, 'concession fee';
  assert cl_fees_run(b) = 0, 'run again adds nothing';
  -- pay 2000: oldest first
  r := cl_pay(b, s1, 2000, 'upi');
  assert (r->>'receipt_no')::int = 1 and jsonb_array_length(r->'allocations') = 2, 'receipt ' || r::text;
  assert (select status from cl_fees where student_id = s1 and batch_id = bm and period = to_char(m2, 'YYYY-MM')) = 'paid', 'oldest paid';
  assert (r->>'still_due')::numeric = 1500*3 + 4000 + 2000 - 2000, 'still due ' || (r->>'still_due');
  begin perform cl_pay(b, s1, 999999, 'cash'); assert false, 'overpay'; exception when others then assert sqlerrm like 'That''s more than what is due%', sqlerrm; end;
  r := cl_pay(b, s2, 1200, 'cash', array(select id from cl_fees where student_id = s2));
  assert (select status from cl_fees where student_id = s2) = 'paid' and (r->>'receipt_no')::int = 2, 'chosen fee paid';
  perform cl_pay_cancel(b, (select id from cl_payments where business_id = b and receipt_no = 1));
  assert (select coalesce(sum(paid), 0) from cl_fees where student_id = s1) = 0, 'cancel puts it back';
  perform cl_fee_adjust(b, (select id from cl_fees where student_id = s1 and batch_id = bo), 500, false);
  assert (select amount - discount from cl_fees where student_id = s1 and batch_id = bo) = 1500, 'discount';
  perform cl_fee_adjust(b, (select id from cl_fees where student_id = s1 and batch_id = bq), 0, true);
  assert (select status from cl_fees where student_id = s1 and batch_id = bq) = 'waived', 'waived';
  perform cl_fee_add(b, jsonb_build_object('student_id', s1, 'title', 'Books', 'amount', 350));
  -- attendance (front desk writes the table directly)
  insert into cl_attendance (business_id, batch_id, student_id, day, status) values (b, bm, s1, current_date, 'A'), (b, bm, s2, current_date, 'P');
  insert into cl_attendance (business_id, batch_id, student_id, day, status) values (b, bm, s1, current_date, 'L') on conflict (batch_id, student_id, day) do update set status = excluded.status;
  update cl_attendance set status = 'A' where student_id = s1 and day = current_date;
  insert into cl_enquiries (business_id, name, phone, grade, interest, next_follow) values (b, 'Rohan', '9822200003', 'Class 9', 'Maths', current_date);
  insert into cl_tests (business_id, batch_id, name, max_marks, test_date) values (b, bm, 'Unit test 1', 50, current_date - 1);
  insert into cl_marks (test_id, student_id, business_id, marks) select id, s1, b, 42 from cl_tests where batch_id = bm;
  insert into cl_marks (test_id, student_id, business_id, marks) select id, s2, b, 45 from cl_tests where batch_id = bm;
  r := cl_dashboard(b);
  assert (r->>'students')::int = 2 and (r->>'batches')::int = 3, 'dash counts ' || r::text;
  assert jsonb_array_length(r->'absent_today') = 1 and r->'absent_today'->0->>'name' = 'Aarav Shah', 'absent today';
  assert (r->>'att_7d')::int = 50, 'attendance % ' || (r->>'att_7d');
  assert (r->>'enq_due')::int = 1 and (r->>'collected_month')::numeric = 1200, 'enquiries & collected';
  assert (r->>'due_total')::numeric = 4500 + 1500 + 350, 'due total ' || (r->>'due_total');
  assert jsonb_array_length(r->'birthdays') = 1, 'birthday';
  perform set_config('t.tok', (select token from cl_students where id = s1), false);
  begin insert into cl_attendance (business_id, batch_id, student_id, day, status) values (b, gen_random_uuid(), s1, current_date, 'P'); assert false, 'bad batch';
  exception when others then null; end;
end $$;

-- front desk: students & attendance yes, money no
select pg_temp.as_user('00000000-0000-0000-0000-0000000c1a55');
do $$ declare b uuid := current_setting('t.b')::uuid; r jsonb; begin
  assert (select count(*) from cl_students where business_id = b) = 2, 'desk sees students';
  assert (select count(*) from cl_fees where business_id = b) = 0, 'desk cannot see fees';
  insert into cl_attendance (business_id, batch_id, student_id, day, status) select b, batch_id, student_id, current_date - 1, 'P' from cl_enrolments where business_id = b and fee_amount = 1200;
  r := cl_dashboard(b);
  assert not (r ? 'collected_month'), 'no money on desk dashboard';
  begin perform cl_pay(b, (select id from cl_students where business_id = b limit 1), 100, 'cash'); assert false, 'desk pay';
  exception when others then assert sqlerrm like 'You can''t take fees%', sqlerrm; end;
end $$;

-- stranger sees nothing
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin
  assert (select count(*) from cl_students where business_id = current_setting('t.b')::uuid) = 0, 'stranger blocked';
  begin perform cl_dashboard(current_setting('t.b')::uuid); assert false, 'stranger dash'; exception when others then assert sqlerrm = 'Not allowed', sqlerrm; end;
end $$;

-- parent page with the link, no login
reset role; set role anon;
do $$ declare r jsonb; begin
  r := cl_report(current_setting('t.tok'));
  assert r->'student'->>'name' = 'Aarav Shah', 'parent page';
  assert (r->'tests'->0->>'rank')::int = 2 and (r->'tests'->0->>'of')::int = 2 and (r->'tests'->0->>'avg')::numeric = 43.5, 'rank ' || (r->'tests')::text;
  assert (r->'attendance'->>'absent')::int = 1, 'attendance on parent page';
  assert jsonb_array_length(r->'fees_due') = 5, 'fees due shown ' || (r->'fees_due')::text;
  assert cl_report('nope') is null, 'bad token';
  begin perform 1 from cl_students limit 1; assert false, 'anon table'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin assert cl_fees_all() >= 0, 'nightly'; end $$;
\echo CLASSES TESTS PASSED
