-- Interns: weekly one-to-one meets with the admin. Planning, switching, no overlaps, office hours, no WhatsApp.
--   psql -d bgp -f tests/test_intern_weekly_meets.sql   (rolls back)
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
create function pg_temp.fails(s text, want text) returns void language plpgsql as $$ begin
  begin execute s; exception when others then if sqlerrm ilike '%' || want || '%' then return; end if; raise exception 'wrong error: % (wanted %)', sqlerrm, want; end;
  raise exception 'should have failed: %', want; end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;
delete from in_wa_queue; delete from in_meetings; delete from in_people; delete from in_groups;
update in_settings set shift_start = '11:00', shift_end = '19:00', workdays = '{1,2,3,4,5,6}', admin_phone = '919999999999' where id = 1;
update in_meet_settings set windows = '[]', minutes = 30, auto = false where id = 1;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000d101', 'wm.a@example.test'), ('00000000-0000-0000-0000-00000000d102', 'wm.b@example.test') on conflict (id) do nothing;
insert into in_people (id, email, name, phone, user_id, start_date) values
  ('00000000-0000-0000-0000-0000000000a1', 'wm.a@example.test', 'Asha Trial', '9876500201', '00000000-0000-0000-0000-00000000d101', current_date - 30),
  ('00000000-0000-0000-0000-0000000000a2', 'wm.b@example.test', 'Bilal Trial', '9876500202', '00000000-0000-0000-0000-00000000d102', current_date - 30),
  ('00000000-0000-0000-0000-0000000000a3', 'wm.c@example.test', 'Chitra Trial', '9876500203', null, current_date - 30);
create temp table k as select in_monday(in_today()) + 7 as mon; grant select on k to authenticated;
create function pg_temp.at(d int, t text) returns timestamptz language sql as $$ select ((select mon from k) + d + t::time) at time zone 'Asia/Kolkata' $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.fails('select in_meet_plan(current_date)', 'Choose your days');
select pg_temp.fails($$select in_meet_settings_save('{"minutes": 20, "windows": []}')$$, '30 to 60');
select pg_temp.fails($$select in_meet_settings_save('{"minutes": 30, "windows": [{"dow": 1, "from": "10:00", "to": "12:00"}]}')$$, 'office hours');
select pg_temp.fails($$select in_meet_settings_save('{"minutes": 30, "windows": [{"dow": 0, "from": "12:00", "to": "13:00"}]}')$$, 'working day');
select in_meet_settings_save('{"minutes": 30, "place": "Khamla office", "auto": true, "windows": [{"dow": 1, "from": "15:00", "to": "17:00"}, {"dow": 3, "from": "15:00", "to": "16:00"}]}') \g /dev/null
-- Kunal already has a meeting Monday 15:15-15:45, and a guest was asked to move one to Monday 16:00
insert into in_meetings (title, with_name, starts_at, minutes) values ('Cafe owner', 'X', pg_temp.at(0, '15:15'), 30);
insert into in_meetings (title, with_name, starts_at, new_starts_at, minutes, status) values ('Moving', 'Y', pg_temp.at(4, '12:00'), pg_temp.at(0, '16:00'), 30, 'change_requested');
do $$ declare r jsonb; begin
  r := in_meet_plan((select mon + 2 from k));
  assert (r->>'booked')::int = 3 and jsonb_array_length(r->'left') = 0, 'all booked ' || r::text;
  assert (select array_agg(starts_at order by starts_at) from in_meetings where person_id is not null) = array[pg_temp.at(0, '16:30'), pg_temp.at(2, '15:00'), pg_temp.at(2, '15:30')], 'only free times';
  assert (select bool_and(place = 'Khamla office' and with_phone = '' and rem_owner_at is not null) from in_meetings where person_id is not null), 'place and quiet';
  assert (in_meet_plan((select mon from k))->>'booked')::int = 0, 'second run books nothing';
  assert (select count(*) from in_wa_queue) = 0, 'no WhatsApp';
end $$;
select pg_temp.fails($$select in_meet_set((select id from in_meetings where person_id::text like '%a1'), null, pg_temp.at(0, '15:30'), 30)$$, 'You already have "Cafe owner"');
select pg_temp.fails($$select in_meet_set((select id from in_meetings where person_id::text like '%a1'), null, pg_temp.at(0, '18:45'), 30)$$, 'office hours');
select in_meet_set(null, '00000000-0000-0000-0000-0000000000a3', pg_temp.at(5, '12:00'), 60) \g /dev/null
select pg_temp.fails('select in_meet_auto()', 'permission denied');
select pg_temp.fails('select in_meet_fill(current_date, true)', 'permission denied');

-- Asha: sees only her own meet, no titles of other meetings, and switches it
select pg_temp.as_user('00000000-0000-0000-0000-00000000d101');
do $$ declare r jsonb := in_meet_mine(); m uuid; begin
  assert (select count(*) from in_meetings) = 0, 'table stays private';
  assert jsonb_array_length(r->'meets') = 1 and r::text not like '%Cafe%' and r::text not like '%Bilal%', 'own meet only';
  assert jsonb_array_length(r->'meets'->0->'free') = 0, 'every slot is taken ' || r::text;
end $$;
reset role; delete from in_meetings where title = 'Cafe owner'; set role authenticated;
do $$ declare r jsonb := in_meet_mine(); m uuid := (r->'meets'->0->>'id')::uuid; begin
  assert jsonb_array_length(r->'meets'->0->'free') = 2, 'two open now ' || r::text;
  perform pg_temp.fails(format('select in_meet_switch(%L, pg_temp.at(0, ''16:00''))', m), 'no longer free');
  perform pg_temp.fails(format('select in_meet_switch(%L, pg_temp.at(1, ''15:00''))', m), 'no longer free');
  perform in_meet_switch(m, pg_temp.at(0, '15:30'));
  assert (in_meet_mine()->'meets'->0->>'moved')::boolean, 'marked as switched';
end $$;
select pg_temp.fails('select in_meet_board(current_date)', 'Not allowed');
select pg_temp.fails('select in_meet_plan(current_date)', 'Not allowed');
select pg_temp.fails($$select in_meet_settings_save('{"minutes": 30}')$$, 'Not allowed');
select pg_temp.fails($$select in_meet_set(null, '00000000-0000-0000-0000-0000000000a1', now() + interval '1 day', 30)$$, 'Not allowed');
-- Bilal can't touch Asha's meet
reset role; create temp table am as select id from in_meetings where person_id = '00000000-0000-0000-0000-0000000000a1'; grant select on am to authenticated; set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000d102');
select pg_temp.fails('select in_meet_switch((select id from am), pg_temp.at(0, ''15:00''))', 'Meet not found');

-- approved leave, repeat of last week's time, automatic planning, clash flag, quiet reminders
reset role;
insert into in_requests (person_id, kind, day_from, day_to, reason, status) select '00000000-0000-0000-0000-0000000000a2', 'leave', mon + 7, mon + 7, 'family function', 'approved' from k;
do $$ declare r jsonb := in_meet_fill((select mon + 7 from k), false); begin
  assert (r->>'booked')::int = 3, r::text;
  assert (select starts_at from in_meetings where person_id::text like '%a1' order by starts_at desc limit 1) = pg_temp.at(7, '15:30'), 'same time as last week';
  assert (select extract(dow from starts_at at time zone 'Asia/Kolkata') from in_meetings where person_id::text like '%a2' order by starts_at desc limit 1) = 3, 'not on the leave day';
  update in_meetings set status = 'cancelled' where person_id::text like '%a1' and starts_at = pg_temp.at(7, '15:30');
  assert (in_meet_fill((select mon + 7 from k), false)->>'booked')::int = 0, 'auto leaves a cancelled meet alone';
  assert (in_meet_fill((select mon + 7 from k), true)->>'booked')::int = 1, 'the button books it again';
  delete from in_meetings where status <> 'x'; delete from in_wa_queue;
  insert into in_meetings (title, starts_at, person_id) values ('Weekly meet', now() + interval '1 hour', '00000000-0000-0000-0000-0000000000a1');
  update in_meetings set rem_owner_at = null, with_phone = '9876500201';
  perform in_wa_tick();
  assert (select count(*) from in_wa_queue where kind like 'in_meeting%') = 0, 'reminder job skips one-to-ones';
end $$;
set role anon; select pg_temp.as_user(null);
select pg_temp.fails('select in_meet_mine()', 'permission denied');
reset role; rollback;
\echo WEEKLY MEETS TESTS PASSED
