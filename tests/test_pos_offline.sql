-- Offline billing sync: same client_id never makes a second KOT or bill; offline time and number are kept.
-- Run after test_inventory.sql:  psql -d bgp -f tests/test_pos_offline.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin select id into b from businesses where name = 'Level Up Gaming'; perform set_config('t.b', b::text, false);
  delete from pos_bills where business_id = b; delete from orders where business_id = b; update menu_settings set gst_rate = 0, service_charge = 0 where business_id = b; end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; it uuid; t uuid; k1 jsonb; k2 jsonb; r1 jsonb; r2 jsonb; v_at timestamptz := now() - interval '40 minutes'; begin
  select id into it from menu_items where business_id = b and available and combo is null and options = '[]'::jsonb order by price limit 1;
  select id into t from dining_tables where business_id = b and active order by sort limit 1;
  begin perform pos_kot_sync(b, jsonb_build_object('table_id', t, 'items', jsonb_build_array(jsonb_build_object('item_id', it)))); assert false, 'needs client id';
  exception when others then assert sqlerrm like 'Missing client id%', sqlerrm; end;
  k1 := pos_kot_sync(b, jsonb_build_object('client_id', 'kot-aaaaaaaa', 'offline_at', v_at, 'table_id', t, 'items', jsonb_build_array(jsonb_build_object('item_id', it, 'qty', 2))));
  k2 := pos_kot_sync(b, jsonb_build_object('client_id', 'kot-aaaaaaaa', 'offline_at', v_at, 'table_id', t, 'items', jsonb_build_array(jsonb_build_object('item_id', it, 'qty', 2))));
  assert (k2->>'duplicate')::boolean and k2->>'order_id' = k1->>'order_id', k2::text;
  assert (select count(*) from orders where business_id = b) = 1 and abs(extract(epoch from (select created_at from orders where id = (k1->>'order_id')::uuid) - v_at)) < 1;
  r1 := pos_bill_sync(b, jsonb_build_object('client_id', 'bill-bbbbbbbb', 'offline_no', 'OFF-A1-1', 'offline_at', v_at + interval '30 minutes', 'table_id', t,
          'payments', jsonb_build_array(jsonb_build_object('mode', 'cash', 'amount', (select 2 * price from menu_items where id = it)))));
  r2 := pos_bill_sync(b, jsonb_build_object('client_id', 'bill-bbbbbbbb', 'table_id', t, 'payments', '[]'::jsonb));
  assert (r2->>'duplicate')::boolean and r2->>'id' = r1->>'id' and r1->>'offline_no' = 'OFF-A1-1' and r1->>'status' = 'paid', r1::text;
  assert (select count(*) from pos_bills where business_id = b) = 1;
  assert abs(extract(epoch from (select created_at from pos_bills where id = (r1->>'id')::uuid) - (v_at + interval '30 minutes'))) < 1, 'offline time kept';
  -- a bill made offline for a takeaway whose KOT was also offline: KOT syncs first, then the bill uses the server ref
  k1 := pos_kot_sync(b, jsonb_build_object('client_id', 'kot-cccccccc', 'kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', it))));
  r1 := pos_bill_sync(b, jsonb_build_object('client_id', 'bill-dddddddd', 'ref', k1->>'ref', 'unpaid', true));
  assert r1->>'status' = 'unpaid', r1::text;
  k1 := pos_kot_sync(b, jsonb_build_object('client_id', 'kot-ffffffff', 'kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', it, 'qty', 3))));
  r1 := pos_bill_sync(b, jsonb_build_object('client_id', 'bill-gggggggg', 'ref', k1->>'ref', 'pay_full', 'upi', 'offline_no', 'OFF-A1-2'));
  assert r1->>'status' = 'paid' and (r1->>'due')::numeric = 0 and r1->'payments'->0->>'mode' = 'upi', r1::text;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin perform pos_bill_sync(current_setting('t.b')::uuid, '{"client_id":"bill-eeeeeeee"}'); assert false; exception when others then assert sqlerrm like '%Not allowed%', sqlerrm; end $$;
reset role;
\echo test_pos_offline PASSED
