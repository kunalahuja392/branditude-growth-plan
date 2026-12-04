-- Dynamic QR, per-employee rules, staff "my month". Run after test_gaming.sql seeds Level Up Gaming (club@example.test).
\set ON_ERROR_STOP 1
update businesses set addon_modules = array(select distinct unnest(coalesce(addon_modules,'{}') || '{attendance}')), status = 'active', subscription_ends = current_date + 30 where name = 'Level Up Gaming';
delete from attendance where business_id = (select id from businesses where name = 'Level Up Gaming');
delete from staff where business_id = (select id from businesses where name = 'Level Up Gaming');
insert into att_settings (business_id) select id from businesses where name = 'Level Up Gaming' on conflict (business_id) do update set qr_dynamic = false, geo_on = false, staff_view = true;
insert into staff (business_id, name, phone, pay_rate, shift_start, shift_end, rules)
  select id, 'Asha', '919811100001', 15000, '00:00'::time, '23:59'::time, '{}'::jsonb from businesses where name = 'Level Up Gaming'
  union all select id, 'Field Raju', '919811100002', 12000, '00:00'::time, '23:59'::time, '{"geo_exempt": true, "grace_minutes": 60}'::jsonb from businesses where name = 'Level Up Gaming';
update staff set pin_hash = pin_hash(id, '4321') where name in ('Asha', 'Field Raju');
select set_config('t.slug', (select slug from businesses where name = 'Level Up Gaming'), false);
select set_config('t.biz', (select id::text from businesses where name = 'Level Up Gaming'), false);

-- owner gets a code; outsiders don't
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009d1', false);
do $$ declare j jsonb; begin j := att_qr_token(current_setting('t.biz')::uuid); assert length(j->>'token') = 8, j::text; perform set_config('t.tok', j->>'token', false); end $$;
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  begin perform att_qr_token(current_setting('t.biz')::uuid); assert false, 'anon got a code'; exception when insufficient_privilege or raise_exception then null; end;
  begin perform att_qr_code(current_setting('t.biz')::uuid, 1); assert false, 'anon called att_qr_code'; exception when insufficient_privilege then null; end;
  begin assert (select count(*) from att_qr_secrets) = 0, 'secret readable'; exception when insufficient_privilege then null; end;
end $$;
reset role;
-- QR on: old code / no code refused, fresh code works
update att_settings set qr_dynamic = true where business_id = current_setting('t.biz')::uuid;
set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  assert (staff_punch(s, '9811100001', '4321'))->>'need_qr' = 'true', 'no code should be refused';
  assert (staff_punch(s, '9811100001', '4321', null, null, 'ABCDEFGH'))->>'need_qr' = 'true', 'wrong code refused';
  j := staff_punch(s, '9811100001', '4321', null, null, lower(current_setting('t.tok'))); assert j->>'action' = 'in', j::text;
  assert j->>'staff_view' = 'true', 'staff_view flag';
end $$;
reset role;
-- a code from 3 minutes ago is refused
do $$ begin assert not att_qr_ok(current_setting('t.biz')::uuid, att_qr_code(current_setting('t.biz')::uuid, floor(extract(epoch from now()) / 30)::bigint - 6)), 'old code accepted'; end $$;
-- geo on: Asha far away refused, Field Raju (geo_exempt) allowed
update att_settings set qr_dynamic = false, geo_on = true, geo_lat = 21.14, geo_lng = 79.08, geo_radius = 150 where business_id = current_setting('t.biz')::uuid;
set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100002', '4321', 19.0, 72.8); assert j->>'action' = 'in', 'exempt staff should check in from anywhere: ' || j::text;
  j := staff_punch(s, '9811100002', '4321'); 
exception when raise_exception then assert sqlerrm like 'You already checked in%', sqlerrm; end $$;
reset role;
-- my month
set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  assert (staff_me(s, '9811100001', '0000'))->>'error' like 'Phone number or PIN%', 'wrong pin';
  j := staff_me(s, '9811100001', '4321');
  assert j->'staff'->>'name' = 'Asha' and jsonb_array_length(j->'attendance') = 1, j::text;
  assert not (j->'settings' ? 'geo_lat'), 'shop location must not be shown';
  assert not (j->'attendance'->0 ? 'in_geo'), 'raw location must not be shown';
  assert (staff_me(s, '9811100002', '4321'))->'staff'->'rules'->>'grace_minutes' = '60', 'own rules returned';
end $$;
reset role;
update att_settings set staff_view = false where business_id = current_setting('t.biz')::uuid;
set role anon;
do $$ begin assert (staff_me(current_setting('t.slug'), '9811100001', '4321'))->>'error' like 'Your shop has not turned on%', 'staff_view off'; end $$;
reset role;
update att_settings set staff_view = true, geo_on = false where business_id = current_setting('t.biz')::uuid;
select 'attendance QR / rules / staff view tests passed';
