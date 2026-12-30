\set ON_ERROR_STOP 1
\set QUIET 1
-- Gaming club: no two bookings on one station at the same time (migration 20261229000114).
-- Run after test_platform and test_gaming on the same database (uses the club "Level Up Gaming"
-- with PS5 #1, PS5 #2 and PC #1, and its staff user):
--   psql -d bgp -f tests/test_booking_clash.sql      (ends with "BOOKING CLASH TESTS PASSED")
-- Five saves at the same moment are checked separately (parallel sessions), see the end of this file.

create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
create function pg_temp.biz() returns uuid language sql as $$ select id from businesses where name = 'Level Up Gaming' limit 1 $$;
create function pg_temp.st(n text) returns uuid language sql as $$ select id from gc_stations where business_id = pg_temp.biz() and name = n $$;
-- 4 days ahead at hh:mm IST (hh may be 24+ for after midnight)
create function pg_temp.at(hh int, mm int default 0) returns timestamptz language sql as $$
  select ((current_date + 4)::timestamp + make_interval(hours => hh, mins => mm)) at time zone 'Asia/Kolkata' $$;
create function pg_temp.sv(p jsonb) returns jsonb language sql as $$ select gc_booking_save(pg_temp.biz(), p) $$;
create function pg_temp.bk(st text, hh int, mm int default 0, mins int default 60, nm text default 'Test') returns jsonb language sql as $$
  select jsonb_build_object('customer_name', nm, 'station_id', pg_temp.st(st), 'start_at', pg_temp.at(hh, mm), 'minutes', mins) $$;
-- the save must fail with a message like `msg`, and leave the bookings table exactly as it was
create function pg_temp.refused(p jsonb, msg text, what text) returns text language plpgsql as $$
declare n0 bigint; h0 text; m text; h text;
begin
  select count(*), md5(string_agg(id::text || station_id::text || start_at::text || minutes::text || status, ',' order by id)) into n0, h0 from gc_bookings where business_id = pg_temp.biz();
  begin
    perform pg_temp.sv(p);
    raise exception 'NOT REFUSED: %', what;
  exception when others then
    get stacked diagnostics m = message_text, h = pg_exception_hint;
    if m like 'NOT REFUSED:%' then raise exception '%', m; end if;
    assert m like msg, format('%s: wrong message "%s"', what, m);
  end;
  assert (select count(*) from gc_bookings where business_id = pg_temp.biz()) = n0, what || ': a row was left behind';
  assert (select md5(string_agg(id::text || station_id::text || start_at::text || minutes::text || status, ',' order by id)) from gc_bookings where business_id = pg_temp.biz()) is not distinct from h0, what || ': bookings changed';
  return h;
end $$;
grant execute on all functions in schema pg_temp to authenticated;

-- clean slate for this club (test database only)
update gc_sessions set status = 'cancelled', end_at = now() where business_id = pg_temp.biz() and status in ('running', 'paused');
delete from gc_bookings where business_id = pg_temp.biz();

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d2');

\echo '--- 1. overlaps on one station are refused'
do $$ declare a jsonb; c jsonb; e jsonb; h text; begin
  a := pg_temp.sv(pg_temp.bk('PS5 #1', 19, 0, 60, 'Asha'));             -- 7:00 to 8:00 PM
  perform pg_temp.refused(pg_temp.bk('PS5 #1', 19, 30), '%PS5 #1 is already booked%to 8:00 pm for Asha%', '7:30 PM');
  perform pg_temp.refused(pg_temp.bk('PS5 #1', 19, 0), '%already booked%', '7:00 PM');
  perform pg_temp.refused(pg_temp.bk('PS5 #1', 18, 0, 240), '%already booked%', '6 to 10 PM');
  perform pg_temp.refused(pg_temp.bk('PS5 #1', 18, 0, 240) || '{"allow_running": true}', '%already booked%', '6 to 10 PM, Book anyway');
  -- touching and other stations save
  perform pg_temp.sv(pg_temp.bk('PS5 #1', 18, 0, 60, 'Before'));
  c := pg_temp.sv(pg_temp.bk('PS5 #1', 20, 0, 60, 'After'));
  e := pg_temp.sv(pg_temp.bk('PS5 #2', 19, 0, 60, 'Other'));
  assert (select count(*) from gc_bookings where business_id = pg_temp.biz()) = 4;
end $$;

\echo '--- 2. edits that take a taken slot are refused, others save'
do $$ declare a uuid; c uuid; e uuid; begin
  select id into a from gc_bookings where customer_name = 'Asha';
  select id into c from gc_bookings where customer_name = 'After';
  select id into e from gc_bookings where customer_name = 'Other';
  perform pg_temp.refused(jsonb_build_object('id', c, 'start_at', pg_temp.at(19, 45)), '%already booked%', 'move 8 PM to 7:45');
  perform pg_temp.refused(jsonb_build_object('id', a, 'minutes', 90), '%already booked%', '7 PM made 90 min');
  perform pg_temp.refused(jsonb_build_object('id', a, 'station_id', pg_temp.st('PS5 #2')), '%PS5 #2 is already booked%', '7 PM moved to PS5 #2');
  perform pg_temp.sv(jsonb_build_object('id', a, 'minutes', 45));                   -- shorter, own slot
  perform pg_temp.sv(jsonb_build_object('id', a, 'notes', 'birthday', 'customer_name', 'Asha K'));
  perform pg_temp.sv(jsonb_build_object('id', a, 'minutes', 60));                   -- back to 60, still its own slot
  assert (select minutes from gc_bookings where id = a) = 60 and (select notes from gc_bookings where id = a) = 'birthday';
end $$;

\echo '--- 3. cancel / no-show free the slot; bringing one back onto a taken slot is refused'
do $$ declare e uuid; n jsonb; begin
  select id into e from gc_bookings where customer_name = 'Other';
  perform pg_temp.sv(jsonb_build_object('id', e, 'status', 'no_show'));
  n := pg_temp.sv(pg_temp.bk('PS5 #2', 19, 0, 60, 'Taker'));
  perform pg_temp.refused(jsonb_build_object('id', e, 'status', 'confirmed'), '%already booked%for Taker%', 'no-show back to confirmed');
  perform pg_temp.sv(jsonb_build_object('id', n->>'id', 'status', 'cancelled'));
  perform pg_temp.sv(pg_temp.bk('PS5 #2', 19, 30, 30, 'Into cancelled slot'));
end $$;

\echo '--- 4. after midnight is compared by real time'
do $$ begin
  perform pg_temp.sv(pg_temp.bk('PC #1', 23, 30, 60, 'Night'));           -- 11:30 PM to 12:30 AM
  perform pg_temp.refused(pg_temp.bk('PC #1', 24, 0, 60), '%PC #1 is already booked%12:30 am for Night%', '12 to 1 AM');
  perform pg_temp.sv(pg_temp.bk('PC #1', 24, 30, 60, 'Late'));            -- 12:30 to 1:30 AM touches
end $$;

\echo '--- 5. old overlapping bookings stay editable; the past never blocks'
reset role;
insert into gc_bookings (business_id, station_id, customer_name, start_at, minutes, status)
values (pg_temp.biz(), pg_temp.st('PS5 #2'), 'Old A', pg_temp.at(15), 60, 'confirmed'),
       (pg_temp.biz(), pg_temp.st('PS5 #2'), 'Old B', pg_temp.at(15, 30), 60, 'confirmed');
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d2');
do $$ declare oa uuid; ob uuid; p1 jsonb; begin
  select id into oa from gc_bookings where customer_name = 'Old A';
  select id into ob from gc_bookings where customer_name = 'Old B';
  perform pg_temp.sv(jsonb_build_object('id', oa, 'customer_name', 'Old A2', 'notes', 'x', 'players', 3));
  perform pg_temp.sv(jsonb_build_object('id', ob, 'status', 'cancelled'));
  -- two bookings for the same time five hours ago (written down late)
  p1 := jsonb_build_object('customer_name', 'Past 1', 'station_id', pg_temp.st('PC #1'), 'start_at', now() - interval '5 hours', 'minutes', 60);
  perform pg_temp.sv(p1); perform pg_temp.sv(p1 || '{"customer_name":"Past 2"}');
  -- a station of another club
  perform pg_temp.refused(jsonb_build_object('customer_name', 'X', 'station_id', gen_random_uuid(), 'start_at', pg_temp.at(10)), 'Station not found', 'foreign station');
end $$;

\echo '--- 6. online requests ("Any PS5") get the first free PS5 on approval'
reset role;
insert into gc_bookings (business_id, station_type, customer_name, start_at, minutes, status, source)
values (pg_temp.biz(), 'PS5', 'Web 1', pg_temp.at(12), 60, 'pending', 'online'),
       (pg_temp.biz(), 'PS5', 'Web 2', pg_temp.at(12, 15), 60, 'pending', 'online'),
       (pg_temp.biz(), 'PS5', 'Web 3', pg_temp.at(12, 30), 60, 'pending', 'online');
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d2');
do $$ declare w jsonb; begin
  w := pg_temp.sv(jsonb_build_object('id', (select id from gc_bookings where customer_name = 'Web 1'), 'status', 'confirmed'));
  assert (w->>'station_id')::uuid = pg_temp.st('PS5 #1'), 'Web 1 gets PS5 #1';
  w := pg_temp.sv(jsonb_build_object('id', (select id from gc_bookings where customer_name = 'Web 2'), 'status', 'confirmed'));
  assert (w->>'station_id')::uuid = pg_temp.st('PS5 #2'), 'Web 2 gets PS5 #2';
  perform pg_temp.refused(jsonb_build_object('id', (select id from gc_bookings where customer_name = 'Web 3'), 'status', 'confirmed'), 'No PS5 station is free%', 'third PS5 request');
  assert (select status from gc_bookings where customer_name = 'Web 3') = 'pending', 'Web 3 stays pending';
end $$;

\echo '--- 7. a game on the station: stop and ask, Book anyway, start from own booking'
reset role;
delete from gc_bookings where business_id = pg_temp.biz() and start_at between now() - interval '1 hour' and now() + interval '4 hours';
with g as (insert into gc_sessions (business_id, station_id, start_at, booked_minutes, status, customer_name)
           values (pg_temp.biz(), pg_temp.st('PS5 #1'), now(), 60, 'running', 'Gamer') returning id)
insert into gc_intervals (session_id, start_at) select id, now() from g;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d2');
do $$ declare h text; k jsonb; s jsonb; begin
  h := pg_temp.refused(jsonb_build_object('customer_name', 'Soon', 'station_id', pg_temp.st('PS5 #1'), 'start_at', now() + interval '30 minutes', 'minutes', 60),
                       '%PS5 #1 has a game on until%', 'booking over running game');
  assert h = 'gc_game_on', 'hint gc_game_on, got ' || coalesce(h, 'null');
  k := pg_temp.sv(jsonb_build_object('customer_name', 'Soon', 'station_id', pg_temp.st('PS5 #1'), 'start_at', now() + interval '30 minutes', 'minutes', 60, 'allow_running', true));
  perform pg_temp.sv(jsonb_build_object('customer_name', 'Later', 'station_id', pg_temp.st('PS5 #2'), 'start_at', now() + interval '90 minutes', 'minutes', 60));
  perform pg_temp.sv(jsonb_build_object('customer_name', 'Later1', 'station_id', pg_temp.st('PS5 #1'), 'start_at', now() + interval '90 minutes', 'minutes', 60));
end $$;
-- start a game from its own booking (PS5 #2) and it becomes "arrived"
do $$ declare b uuid; begin
  select id into b from gc_bookings where customer_name = 'Later';
  perform gc_start(pg_temp.biz(), jsonb_build_object('station_id', pg_temp.st('PS5 #2'), 'booking_id', b, 'booked_minutes', 60));
  assert (select status from gc_bookings where id = b) = 'arrived', 'booking arrived';
end $$;
reset role;
update gc_sessions set status = 'cancelled', end_at = now() where business_id = pg_temp.biz() and status in ('running', 'paused');

\echo 'BOOKING CLASH TESTS PASSED'
-- Five saves at once for one slot: run five psql sessions in parallel, each saving PS5 #1 at the same
-- time a week ahead; exactly one booking must be left (done by hand / script, see the result doc).
