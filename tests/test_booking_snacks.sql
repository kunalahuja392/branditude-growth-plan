\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
create function pg_temp.book(b uuid, st uuid) returns uuid language sql security definer as $$
  insert into public.gc_bookings (business_id, station_id, customer_name, start_at, minutes, status) values (b, st, 'Kartik', now() + interval '15 minutes', 60, 'confirmed') returning id $$;
grant execute on function pg_temp.book(uuid, uuid) to authenticated;
do $$ declare b uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update gc_sessions set status = 'closed', end_at = coalesce(end_at, now()) where business_id = b and status in ('running','paused','billing');
  update gc_intervals set end_at = now() - interval '5 hours' where end_at is null or end_at > now() - interval '5 hours'; end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d2');
do $$ declare b uuid := current_setting('t.b')::uuid; ps uuid; bk uuid; pr uuid; st0 int; v jsonb; ok boolean := false; it bigint; begin
  select id into ps from gc_stations where business_id = b and name = 'PS5 #1';
  select id, stock into pr, st0 from gc_products where business_id = b and track_stock and stock >= 3 limit 1;
  bk := pg_temp.book(b, ps);
  v := gc_booking_item_add(bk, jsonb_build_object('product_id', pr, 'qty', 2));
  v := gc_booking_item_add(bk, jsonb_build_object('name', 'Cigarette', 'price', 30));
  assert jsonb_array_length(v->'calc'->'items') = 2, 'two lines';
  assert (select stock from gc_products where id = pr) = st0 - 2, 'stock taken';
  begin perform gc_booking_save(b, jsonb_build_object('id', bk, 'status', 'cancelled')); exception when others then ok := true; end;
  assert ok, 'cancel blocked while snacks on booking';
  it := (v->'calc'->'items'->1->>'id')::bigint; v := gc_booking_item_remove(it); assert jsonb_array_length(v->'calc'->'items') = 1, 'removed';
  v := gc_start(b, jsonb_build_object('station_id', ps, 'booking_id', bk));
  assert jsonb_array_length(v->'calc'->'items') = 1 and (v->'calc'->'items'->0->>'qty')::numeric = 2, 'items moved to game: ' || (v->'calc'->'items')::text;
  assert jsonb_array_length(gc_booking_items(bk)->'calc'->'items') = 0, 'none left on booking';
end $$;
reset role;
\echo BOOKING SNACK TESTS PASSED
