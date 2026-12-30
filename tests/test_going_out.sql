-- Going out during the day (migration 20261230000115). Run after test_attendance_qr.sql (staff Asha, PIN 4321, at Level Up Gaming).
--   psql -d bgp -f tests/test_going_out.sql      (ends with "GOING OUT TESTS PASSED")
\set ON_ERROR_STOP 1
\set QUIET 1
select set_config('t.slug', (select slug from businesses where name = 'Level Up Gaming'), false);
select set_config('t.biz', (select id::text from businesses where name = 'Level Up Gaming'), false);
update att_settings set qr_dynamic = false, geo_on = false, out_passes = false where business_id = current_setting('t.biz')::uuid;
delete from attendance where business_id = current_setting('t.biz')::uuid;
-- pretend the previous tap was 10 minutes ago (the 2-minute double-tap guard)
create function pg_temp.age10() returns void language sql as $$
  update attendance set check_in = check_in - interval '10 minutes',
    outs = (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('out', (o->>'out')::timestamptz - interval '10 minutes', 'back', (o->>'back')::timestamptz - interval '10 minutes'))), '[]') from jsonb_array_elements(outs) o)
  where business_id = current_setting('t.biz')::uuid $$;

\echo '--- 1. setting off: in / out exactly as before'
set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100001', '4321'); assert j->>'action' = 'in', j::text;
end $$;
reset role; select pg_temp.age10(); set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100001', '4321'); assert j->>'action' = 'out' and j->>'choose' is null, j::text;
  -- p_kind is ignored when the setting is off
  begin perform staff_punch(s, '9811100001', '4321', null, null, null, 'out'); assert false, 'third tap allowed';
  exception when others then assert sqlerrm like 'You already checked out today%', sqlerrm; end;
end $$;
reset role;

\echo '--- 2. setting on: choose, go out, back, leave for the day'
update att_settings set out_passes = true where business_id = current_setting('t.biz')::uuid;
delete from attendance where business_id = current_setting('t.biz')::uuid;
set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100001', '4321'); assert j->>'action' = 'in', j::text;
  -- within 2 minutes: the choice still comes back, but both answers are refused
  j := staff_punch(s, '9811100001', '4321'); assert (j->>'choose')::boolean, j::text;
  begin perform staff_punch(s, '9811100001', '4321', null, null, null, 'out'); assert false, 'out within 2 min';
  exception when others then assert sqlerrm like 'You just tapped at%', sqlerrm; end;
end $$;
reset role; select pg_temp.age10(); set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100001', '4321'); assert (j->>'choose')::boolean and j->>'name' = 'Asha', j::text;
  j := staff_punch(s, '9811100001', '4321', null, null, null, 'out'); assert j->>'action' = 'went_out', j::text;
  -- double tap right after going out is refused (not taken as "back")
  begin perform staff_punch(s, '9811100001', '4321'); assert false, 'back within 2 min';
  exception when others then assert sqlerrm like 'You went out at%', sqlerrm; end;
end $$;
reset role; select pg_temp.age10(); set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  -- any tap while out = back (p_kind doesn't matter)
  j := staff_punch(s, '9811100001', '4321', null, null, null, 'day'); assert j->>'action' = 'back', j::text;
end $$;
reset role; select pg_temp.age10(); set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100001', '4321', null, null, null, 'out'); assert j->>'action' = 'went_out', j::text;
end $$;
reset role; select pg_temp.age10(); set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100001', '4321'); assert j->>'action' = 'back', j::text;
end $$;
reset role; select pg_temp.age10(); set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100001', '4321', null, null, null, 'day'); assert j->>'action' = 'out', j::text;
  begin perform staff_punch(s, '9811100001', '4321'); assert false, 'tap after day out';
  exception when others then assert sqlerrm like 'You already checked out today%', sqlerrm; end;
end $$;
reset role;
do $$ declare a attendance; begin
  select * into a from attendance where business_id = current_setting('t.biz')::uuid;
  assert jsonb_array_length(a.outs) = 2, a.outs::text;
  assert (a.outs->0->>'back') is not null and (a.outs->1->>'back') is not null, a.outs::text;
  assert a.check_out is not null;
end $$;

\echo '--- 3. wrong PIN still refused before anything is asked; changing QR still needed'
set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100001', '0000', null, null, null, 'out'); assert j->>'error' like 'Phone number or PIN is wrong%', j::text;
end $$;
reset role;
update staff set failed_pins = 0, locked_until = null where business_id = current_setting('t.biz')::uuid;
update att_settings set qr_dynamic = true where business_id = current_setting('t.biz')::uuid;
delete from attendance where business_id = current_setting('t.biz')::uuid;
set role anon;
do $$ declare s text := current_setting('t.slug'); j jsonb; begin
  j := staff_punch(s, '9811100001', '4321', null, null, null, 'out'); assert (j->>'need_qr')::boolean, j::text;
end $$;
reset role;
update att_settings set qr_dynamic = false, out_passes = false where business_id = current_setting('t.biz')::uuid;
delete from attendance where business_id = current_setting('t.biz')::uuid;

\echo 'GOING OUT TESTS PASSED'
