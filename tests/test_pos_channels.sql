-- Zomato / Swiggy orders: platform order number required and not repeated, no GST/service on the platform bill, commission + payout, payout received.
-- Run after test_pos_upgrade.sql:  psql -d bgp -f tests/test_pos_channels.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin
  select id into b from businesses where name = 'Level Up Gaming'; perform set_config('t.b', b::text, false);
  delete from pos_bills where business_id = b; delete from orders where business_id = b;
  update menu_settings set gst_rate = 5, gst_inclusive = false, service_charge = 10, channels = '{"zomato":{"on":true,"commission":20},"swiggy":{"on":true,"commission":25}}' where business_id = b;
end $$;

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; cc uuid; k jsonb; k2 jsonb; r jsonb; rep jsonb; n int; begin
  select id into cc from menu_items where business_id = b and name = 'Cold Coffee';
  begin perform pos_kot(b, jsonb_build_object('channel', 'zomato', 'channel_ref', '', 'items', jsonb_build_array(jsonb_build_object('item_id', cc)))); assert false, 'ref needed';
  exception when others then assert sqlerrm like 'Enter the Zomato order number%', sqlerrm; end;
  begin perform pos_kot(b, jsonb_build_object('channel', 'ubereats', 'channel_ref', '1234', 'items', jsonb_build_array(jsonb_build_object('item_id', cc)))); assert false, 'bad app';
  exception when others then assert sqlerrm like 'Unknown delivery app%', sqlerrm; end;
  k := pos_kot(b, jsonb_build_object('channel', 'zomato', 'channel_ref', ' 5678-ab ', 'items', jsonb_build_array(jsonb_build_object('item_id', cc, 'qty', 4))));
  assert k->>'label' = 'Zomato #5678-AB', k->>'label';
  assert (select kind from orders where id = (k->>'order_id')::uuid) = 'delivery';
  begin perform pos_kot(b, jsonb_build_object('channel', 'zomato', 'channel_ref', '5678-AB', 'items', jsonb_build_array(jsonb_build_object('item_id', cc)))); assert false, 'duplicate';
  exception when others then assert sqlerrm like '%already in the POS%', sqlerrm; end;
  -- a second KOT on the same order keeps the platform
  k2 := pos_kot(b, jsonb_build_object('ref', k->>'ref', 'kind', 'delivery', 'items', jsonb_build_array(jsonb_build_object('item_id', cc))));
  assert (select channel from orders where id = (k2->>'order_id')::uuid) = 'zomato';
  -- normal bill call can't be used to dodge: platform bill = 5 x 129 - 45 offer, no service, no GST
  r := pos_channel_bill(b, jsonb_build_object('ref', k->>'ref', 'discount', 45));
  assert (r->>'total')::numeric = 600 and (r->>'tax')::numeric = 0 and (r->>'service')::numeric = 0, r::text;
  assert r->>'status' = 'paid' and r->'payments'->0->>'mode' = 'zomato' and r->>'channel_ref' = '5678-AB', r::text;
  assert (r->>'commission')::numeric = 141.60 and (r->>'payout')::numeric = 458.40, r::text;   -- 20% of 600 = 120 + 18% GST
  begin perform pos_channel_bill(b, jsonb_build_object('ref', k->>'ref')); assert false, 'billed twice';
  exception when others then assert sqlerrm like '%not an open Zomato%', sqlerrm; end;
  -- swiggy
  k := pos_kot(b, jsonb_build_object('channel', 'swiggy', 'channel_ref', '99887', 'items', jsonb_build_array(jsonb_build_object('item_id', cc, 'qty', 2))));
  r := pos_channel_bill(b, jsonb_build_object('ref', k->>'ref'));
  assert (r->>'total')::numeric = 258 and (r->>'commission')::numeric = 76.11, r::text;
  rep := pos_channel_report(b, current_date - 1, current_date + 1);
  assert (rep->'range'->'zomato'->>'sales')::numeric = 600 and (rep->'pending'->'swiggy'->>'payout')::numeric = 181.89, rep::text;
  n := pos_channel_settle(b, 'zomato', current_date + 1); assert n = 1;
  rep := pos_channel_report(b, current_date - 1, current_date + 1);
  assert rep->'pending'->'zomato' is null and rep->'pending'->'swiggy' is not null, rep::text;
  -- day report counts platform bills under delivery
  assert (pos_day_report(b, current_date - 1, current_date + 1)->'by_mode'->>'zomato')::numeric = 600;
end $$;

-- outsiders blocked
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin perform pos_channel_report(current_setting('t.b')::uuid, current_date, current_date); assert false, 'outsider';
exception when others then assert sqlerrm like '%Not allowed%', sqlerrm; end $$;
reset role;
update menu_settings set service_charge = 0 where business_id = current_setting('t.b')::uuid;
\echo test_pos_channels PASSED
