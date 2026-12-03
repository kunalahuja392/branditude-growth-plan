\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update gc_sessions set status = 'cancelled', end_at = now() where business_id = b and status in ('running','paused','billing'); end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; ps uuid; s uuid; bl jsonb; n0 int; n1 int; begin
  select id into ps from gc_stations where business_id = b and name = 'PS5 #1';
  s := (gc_start(b, jsonb_build_object('station_id', ps, 'customer_name', 'Voidy', 'customer_phone', '9876500777'))->>'id')::uuid;
  bl := gc_checkout(s, jsonb_build_object('payments', '[]'::jsonb));
  select count(*) into n0 from visits where business_id = b;
  perform gc_bill_item_add((bl->>'id')::uuid, jsonb_build_object('name', 'Tea', 'price', 20));
  assert (select net from visits where business_id = b and created_at = (bl->>'created_at')::timestamptz) = (select total from gc_bills where id = (bl->>'id')::uuid), 'visit follows added items';
  perform gc_bill_void((bl->>'id')::uuid, 'test');
  select count(*) into n1 from visits where business_id = b;
  assert n1 = n0 - 1, 'visit removed on cancel: ' || n0 || ' -> ' || n1;
end $$;
reset role;
\echo VOID VISIT TESTS PASSED
