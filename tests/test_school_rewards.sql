-- Advance-fee rewards (pay N months ahead → % back as credit used on the next fee) and biometric attendance (early access).
-- Run after test_school.sql:  psql -d bgp -f tests/test_school_rewards.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin
  select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update businesses set category_id = (select id from categories where slug = 'school'), early_access = '{}' where id = b;
  delete from sc_online where business_id = b; delete from sc_credits where business_id = b; delete from cl_payments where business_id = b; delete from sc_certs where business_id = b;
  delete from cl_students where business_id = b; delete from cl_batches where business_id = b; delete from sc_years where business_id = b;
  delete from sc_routes where business_id = b; delete from cl_settings where business_id = b; delete from bio_devices where business_id = b; delete from bio_punches where business_id = b;
  delete from staff where business_id = b and phone in ('919822200501', '919822200502');
end $$;
select set_config('t.m0', (date_trunc('month', current_date) - interval '8 months')::date::text, false);

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; m0 date := current_setting('t.m0')::date; y uuid; sec uuid; s1 uuid; s2 uuid; q jsonb; r jsonb; bal numeric; begin
  y := sc_year_save(b, jsonb_build_object('name', 'R1', 'starts', m0, 'ends', (m0 + interval '1 year' - interval '1 day')::date));
  perform sc_sections_add(b, 'Class 1', '{A}'); select id into sec from cl_batches where year_id = y;
  insert into cl_students (business_id, name, parent_phone) values (b, 'Aditi Rawat', '9822200601') returning id into s1;
  insert into cl_students (business_id, name, parent_phone) values (b, 'Vivaan Joshi', '9822200602') returning id into s2;
  insert into cl_enrolments (business_id, student_id, batch_id, starts) values (b, s1, sec, m0), (b, s2, sec, m0);
  insert into sc_fee_heads (business_id, year_id, name, amount, months) values (b, y, 'Tuition fee', 1000, '{1,2,3,4,5,6,7,8,9,10,11,12}');
  perform cl_fees_run(b);
  assert (select count(*) from cl_fees where student_id = s1) = 9, 'nine months raised';

  -- off by default
  begin perform sc_advance_pay(b, s1, 3, 'cash'); assert false, 'advance while off'; exception when raise_exception then null; end;
  assert (sc_advance_quote(b, s1, 3))->>'pct' = '0', 'no reward while off';
  perform sc_settings_save(b, '{"adv_on": true}');
  q := sc_advance_quote(b, s1, 3);
  assert (q->>'due_now')::numeric = 9000 and (q->>'advance')::numeric = 3000 and (q->>'pct')::numeric = 2 and (q->>'reward')::numeric = 60, 'quote ' || q::text;
  assert (select count(*) from cl_fees where student_id = s1) = 9, 'quote saves nothing';
  assert (sc_advance_quote(b, s1, 1))->>'pct' = '0', 'one month: no reward';
  assert ((sc_advance_quote(b, s1, 2))->>'pct')::numeric = 1, 'two months 1%';

  r := sc_advance_pay(b, s1, 3, 'upi');
  assert (r->>'amount')::numeric = 12000 and (r->>'reward')::numeric = 60, 'advance paid ' || r::text;
  assert (select count(*) from cl_fees where student_id = s1 and status = 'paid') = 12, 'all 12 paid';
  assert sc_credit_balance(s1) = 60, 'credit 60';
  assert cl_fees_run(b) = 0, 'nightly run does not raise them again';

  -- credit is used on the next fee raised
  insert into sc_fee_heads (business_id, year_id, name, amount, months) values (b, y, 'Exam fee', 500, array[extract(month from current_date)::int]);
  perform cl_fees_run(b);
  assert (select discount from cl_fees where student_id = s1 and title like 'Exam fee%') = 60, 'credit used on exam fee';
  assert sc_credit_balance(s1) = 0, 'credit used up';
  assert (select count(*) from sc_credits where student_id = s1 and kind = 'redeem') = 1, 'redeem row';

  -- tiers are editable
  perform sc_settings_save(b, '{"adv_tiers": [{"months": 2, "pct": 5}, {"months": 6, "pct": 8}]}');
  assert ((sc_advance_quote(b, s2, 3))->>'pct')::numeric = 5, '3 months uses 2-month tier';
  begin perform sc_settings_save(b, '{"adv_tiers": [{"months": 13, "pct": 5}]}'); assert false, 'bad tier'; exception when raise_exception then null; end;

  -- owner adjustment
  bal := sc_credit_adjust(b, s2, 100, 'Goodwill'); assert bal = 100, 'adjust';
  begin perform sc_credit_adjust(b, s2, -200, 'too much'); assert false; exception when raise_exception then null; end;
  perform sc_credit_adjust(b, s2, -100, 'undo');
end $$;

-- front desk can't take advance (fees permission) or change credit
select pg_temp.as_user('00000000-0000-0000-0000-0000000c1a55');
do $$ declare b uuid := current_setting('t.b')::uuid; s2 uuid; begin
  select id into s2 from cl_students where business_id = b and name = 'Vivaan Joshi';
  begin perform sc_advance_pay(b, s2, 2, 'cash'); assert false, 'desk took advance'; exception when raise_exception then null; end;
  begin perform sc_credit_adjust(b, s2, 10, 'x'); assert false; exception when raise_exception then null; end;
  begin insert into sc_credits (business_id, student_id, amount, kind) values (b, s2, 1000, 'adjust'); assert false, 'direct credit'; exception when insufficient_privilege then null; end;
end $$;

-- online advance from the parent link
reset role;
do $$ declare b uuid := current_setting('t.b')::uuid; s2 uuid; r jsonb; tot numeric; begin
  select id into s2 from cl_students where business_id = b and name = 'Vivaan Joshi';
  update cl_settings set online_pay = true where business_id = b;
  r := sc_online_start((select token from cl_students where id = s2), 2);
  tot := (r->>'due')::numeric; assert tot = 11500, 'online 2-month total (9 months + exam fee + 2 ahead) ' || r::text;   -- 9 due + 2 ahead
  insert into sc_online (gw_order, business_id, student_id, amount, months) values ('order_ADV', b, s2, tot, 2);
  r := sc_online_paid('order_ADV', 'pay_ADV', (tot * 100)::bigint);
  assert (r->>'reward')::numeric = 100, 'online reward 5% of 2000 ' || r::text;
  assert (select count(*) from cl_fees where student_id = s2 and status in ('due', 'partial')) = 0, 'all paid';
  assert sc_credit_balance(s2) = 100, 'credit 100';
  assert (sc_parent_adv((select token from cl_students where id = s2)))->>'credit' = '100.00', 'parent sees credit';
end $$;
set role anon;
do $$ begin
  assert (sc_parent_adv((select current_setting('t.b'))))  is null, 'bad token';
  begin perform sc_online_paid('x', 'y', 1); assert false; exception when insufficient_privilege then null; end;
  begin perform bio_push('x', '[]'); assert false; exception when insufficient_privilege then null; end;
end $$;

-- biometric
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; begin
  begin perform bio_device_add(b, '{"name":"Gate"}'); assert false, 'biometric without early access'; exception when raise_exception then null; end;
end $$;
reset role;
update businesses set early_access = '{biometric}' where id = current_setting('t.b')::uuid;
insert into staff (business_id, name, phone, bio_code) values (current_setting('t.b')::uuid, 'Meena Pant', '919822200501', '101'), (current_setting('t.b')::uuid, 'Rohit Bisht', '919822200502', '');
set role authenticated;
do $$ declare b uuid := current_setting('t.b')::uuid; k jsonb; begin
  k := bio_device_add(b, '{"name":"Main gate","brand":"eSSL","software":"eTimeTrackLite"}');
  assert k->>'key' like 'bio\_%', 'device key';
  perform set_config('t.key', k->>'key', false);
  begin perform 1 from bio_devices where key_hash is not null; assert false, 'key hash readable'; exception when insufficient_privilege then null; end;
  assert (select count(*) from bio_devices where business_id = b) = 1, 'device listed';
end $$;
reset role;
do $$ declare b uuid := current_setting('t.b')::uuid; r jsonb; d date := (now() at time zone 'Asia/Kolkata')::date - 1; m uuid; begin
  select id into m from staff where business_id = b and bio_code = '101';
  r := bio_push(current_setting('t.key'), jsonb_build_array(
        jsonb_build_object('code', '101', 'at', (d + time '17:32')::text || '+05:30'),
        jsonb_build_object('code', '101', 'at', (d + time '09:04')::text || '+05:30'),
        jsonb_build_object('code', '101', 'at', (d + time '13:00')::text || '+05:30'),
        jsonb_build_object('code', '777', 'at', (d + time '09:10')::text || '+05:30')));
  assert (r->>'new')::int = 4 and r->'unknown_codes' = '["777"]', 'push ' || r::text;
  assert (select to_char(check_in at time zone 'Asia/Kolkata', 'HH24:MI') || '-' || to_char(check_out at time zone 'Asia/Kolkata', 'HH24:MI') from attendance where staff_id = m and day = d) = '09:04-17:32', 'first in, last out';
  assert (select source from attendance where staff_id = m and day = d) = 'biometric', 'source';
  r := bio_push(current_setting('t.key'), jsonb_build_array(jsonb_build_object('code', '101', 'at', (d + time '09:04')::text || '+05:30')));
  assert (r->>'new')::int = 0, 'duplicate ignored';
  begin perform bio_push('wrong', '[]'); assert false; exception when raise_exception then null; end;
  assert (select punches from bio_devices where business_id = b) = 4 and (select last_seen from bio_devices where business_id = b) is not null, 'device stats';
end $$;
set role authenticated;
do $$ declare b uuid := current_setting('t.b')::uuid; r uuid; r2 jsonb; d date := (now() at time zone 'Asia/Kolkata')::date - 2; begin
  select id into r from staff where business_id = b and name = 'Rohit Bisht';
  perform bio_set_codes(b, jsonb_build_array(jsonb_build_object('id', r, 'code', '777')));
  assert (select count(*) from bio_punches where business_id = b and code = '777' and staff_id = r) = 1, 'old punches linked';
  r2 := bio_import(b, jsonb_build_array(jsonb_build_object('code', '777', 'at', (d + time '08:55')::text || '+05:30'), jsonb_build_object('code', '777', 'at', 'not a date')));
  assert (r2->>'attendance')::int = 1, 'import ' || r2::text;
  assert exists (select 1 from attendance where staff_id = r and day = d and check_out is null), 'single punch = check-in only';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000c1a55');
do $$ begin
  begin perform bio_device_add(current_setting('t.b')::uuid, '{}'); assert false, 'desk added device'; exception when raise_exception then null; end;
end $$;
reset role;
\echo REWARDS & BIOMETRIC TESTS PASSED
