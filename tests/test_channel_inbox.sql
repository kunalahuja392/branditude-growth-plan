-- Incoming Zomato / Swiggy orders: stored by the webhook, linked by outlet id, accepted into the POS or rejected; cancels; duplicates.
-- Run after test_pay_qrs.sql:  psql -d bgp -f tests/test_channel_inbox.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin
  select id into b from businesses where name = 'Level Up Gaming'; perform set_config('t.b', b::text, false);
  delete from channel_inbox; delete from channel_links; delete from pos_bills where business_id = b; delete from orders where business_id = b;
end $$;

-- staff without Settings can't link an outlet
update business_members set perms = '{gaming,menu}' where business_id = current_setting('t.b')::uuid and user_id = '00000000-0000-0000-0000-0000000009d2';
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d2');
do $$ begin
  begin insert into channel_links (business_id, channel, outlet_id) values (current_setting('t.b')::uuid, 'zomato', '19876'); assert false, 'staff link';
  exception when insufficient_privilege then null; when others then assert sqlerrm like '%row-level security%', sqlerrm; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
insert into channel_links (business_id, channel, outlet_id) values (current_setting('t.b')::uuid, 'zomato', '19876');
-- clients can't call the webhook's function
do $$ begin perform channel_inbox_add('zomato','order','19876','X1','',1,'[]','','{}'); assert false, 'client add';
exception when insufficient_privilege then null; end $$;
reset role;

-- the webhook (service role) stores calls
do $$ declare r jsonb; begin
  r := channel_inbox_add('zomato', 'order', '19876', '6543219', 'Riya', 387, '[{"name":"Cold Coffee","qty":3,"price":129}]', 'Less ice', '{"raw":1}');
  assert (r->>'business')::uuid = current_setting('t.b')::uuid and not (r->>'duplicate')::boolean, r::text;
  r := channel_inbox_add('zomato', 'order', '19876', '6543219', 'Riya', 387, '[]', '', '{"raw":2}');
  assert (r->>'duplicate')::boolean, 'platform retry ignored';
  r := channel_inbox_add('zomato', 'order', '00000', 'Z-2', '', 100, '[]', '', '{}');
  assert r->>'business' is null and (select status from channel_inbox where ext_order_id = 'Z-2') = 'unmatched';
  perform channel_inbox_add('zomato', 'order', '19876', 'Z-3', '', 129, '[]', '', '{}');
  perform channel_inbox_add('zomato', 'cancel', '19876', 'Z-3', '', null, '[]', '', '{"status":"cancelled"}');
  assert (select status from channel_inbox where ext_order_id = 'Z-3' and event = 'order') = 'cancelled';
end $$;

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; ib uuid; cc uuid; k jsonb; r jsonb; begin
  assert (select count(*) from channel_inbox where status = 'new') = 1, 'owner sees new order';
  assert (select count(*) from channel_inbox where status = 'unmatched') = 0, 'unmatched not visible to the business';
  select id into ib from channel_inbox where ext_order_id = '6543219' and event = 'order';
  select id into cc from menu_items where business_id = b and price = 129 and options = '[]'::jsonb order by name limit 1;
  k := pos_inbox_accept(ib, jsonb_build_array(jsonb_build_object('item_id', cc, 'qty', 3)));
  assert k->>'label' = 'Zomato #6543219' and k->>'channel' = 'zomato', k::text;
  assert (select status from channel_inbox where id = ib) = 'accepted';
  begin perform pos_inbox_accept(ib, jsonb_build_array(jsonb_build_object('item_id', cc))); assert false, 'twice';
  exception when others then assert sqlerrm like '%already accepted%', sqlerrm; end;
  r := pos_channel_bill(b, jsonb_build_object('ref', k->>'ref'));
  assert (r->>'total')::numeric = 387 and r->>'channel_ref' = '6543219', r::text;
end $$;
reset role;
do $$ begin perform channel_inbox_add('zomato', 'order', '19876', 'Z-4', '', 129, '[]', '', '{}'); end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare ib uuid; begin
  select id into ib from channel_inbox where ext_order_id = 'Z-4';
  begin perform pos_inbox_reject(ib, ''); assert false, 'reason'; exception when others then assert sqlerrm like 'Say why%', sqlerrm; end;
  perform pos_inbox_reject(ib, 'Item out of stock');
  assert (select status from channel_inbox where id = ib) = 'rejected';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin assert (select count(*) from channel_inbox) = 0 and (select count(*) from channel_links) = 0, 'outsider'; end $$;
reset role;
update business_members set perms = '{gaming}' where user_id = '00000000-0000-0000-0000-0000000009d2';
\echo test_channel_inbox PASSED
