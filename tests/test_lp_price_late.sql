\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
create function pg_temp.shift(sid uuid, m int) returns void language sql security definer as $$
  update public.gc_sessions set start_at = start_at - make_interval(mins => m) where id = sid;
  update public.gc_intervals set start_at = start_at - make_interval(mins => m) where session_id = sid;
  update public.gc_lp_segments set from_at = from_at - make_interval(mins => m), to_at = to_at - make_interval(mins => m) where session_id = sid $$;
grant execute on function pg_temp.shift(uuid, int) to authenticated;
create function pg_temp.done(sid uuid) returns void language sql security definer as $$ update public.gc_intervals set end_at = now() where session_id = sid and end_at is null; update public.gc_sessions set status = 'cancelled', end_at = now() where id = sid $$;
grant execute on function pg_temp.done(uuid) to authenticated;
create function pg_temp.book(b uuid, st uuid, n text) returns uuid language sql security definer as $$
  insert into public.gc_bookings (business_id, station_id, customer_name, start_at, minutes, status) values (b, st, n, now() - interval '10 minutes', 60, 'confirmed') returning id $$;
grant execute on function pg_temp.book(uuid, uuid, text) to authenticated;
do $$ declare b uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  delete from gc_rules where business_id = b; update gc_sessions set status = 'closed', end_at = coalesce(end_at, now()) where business_id = b and status in ('running','paused','billing');
  update gc_intervals set end_at = now() - interval '5 hours' where end_at is null or end_at > now() - interval '5 hours';
  update gc_settings set tax_percent = 0, round_to = 1, round_mode = 'nearest', min_minutes = 0, round_minutes = 1, charge_booked = false where business_id = b; end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d2');   -- front desk
do $$ declare b uuid := current_setting('t.b')::uuid; ps uuid; s uuid; v jsonb; g bigint; bk uuid; bl jsonb; begin
  select id into ps from gc_stations where business_id = b and name = 'PS5 #1';   -- ₹120/hr
  v := gc_start(b, jsonb_build_object('station_id', ps, 'is_lp', true, 'lp_players', jsonb_build_array('Amit','Rahul'))); s := (v->>'id')::uuid;
  perform pg_temp.shift(s, 30);
  v := gc_lp_split(s, 'Rahul', null, 120);    -- frame worth ₹60, charged ₹120
  assert (v->'calc'->'segments'->0->>'amount')::numeric = 120 and (v->'calc'->'segments'->0->>'auto_amount')::numeric between 59 and 61, 'frame price: ' || (v->'calc'->'segments'->0)::text;
  assert (v->'calc'->>'amount')::numeric between 119 and 121 and (v->'calc'->'per_player'->>'Amit')::numeric = 120, 'total follows frame price: ' || (v->'calc'->>'amount');
  g := (v->'calc'->'segments'->0->>'id')::bigint;
  v := gc_lp_price(g, 100); assert (v->'calc'->'segments'->0->>'amount')::numeric = 100, 'edited';
  v := gc_lp_price(g, null); assert (v->'calc'->'segments'->0->>'amount')::numeric between 59 and 61, 'back to timer price';
  v := gc_lp_price(g, 120);
  perform pg_temp.shift(s, 30);
  bl := gc_checkout(s, jsonb_build_object('lp_final', jsonb_build_object('winner', 'Amit', 'price', 80), 'payments', jsonb_build_array(jsonb_build_object('mode','cash','amount',200))));
  assert (bl->>'total')::numeric = 200, 'bill = 120 + 80: ' || (bl->>'total');
  -- late booking: booked 4:00, arrives 4:10 → start from booked time (a free station)
  select id into ps from gc_stations where business_id = b and active and name <> 'PS5 #1' and id not in (select station_id from gc_sessions where status in ('running','paused','billing')) order by name limit 1;
  bk := pg_temp.book(b, ps, 'Late Lata');
  v := gc_start(b, jsonb_build_object('station_id', ps, 'booking_id', bk, 'start_from', 'booking', 'booked_minutes', 60));
  assert (v->>'start_at')::timestamptz between now() - interval '11 minutes' and now() - interval '9 minutes', 'starts from booking: ' || (v->>'start_at');
  assert (gc_session((v->>'id')::uuid)->'calc'->>'active_minutes')::numeric between 9.9 and 10.2, 'timer counts from 4:00';
  perform pg_temp.done((v->>'id')::uuid);
  bk := pg_temp.book(b, ps, 'Now Neha');
  v := gc_start(b, jsonb_build_object('station_id', ps, 'booking_id', bk, 'booked_minutes', 60));
  assert (v->>'start_at')::timestamptz > now() - interval '5 seconds', 'default starts now: ' || (v->>'start_at');
  perform pg_temp.done((v->>'id')::uuid);
end $$;
reset role;
\echo LP PRICE + LATE START TESTS PASSED
