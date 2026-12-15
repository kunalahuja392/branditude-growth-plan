-- Back of House Co partner: orders with its number, own GST stays on the bill (default), commission, settle, webhook channel.
-- Run after test_pos_offline.sql:  psql -d bgp -f tests/test_boh_partner.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin select id into b from businesses where name = 'Level Up Gaming'; perform set_config('t.b', b::text, false);
  delete from pos_bills where business_id = b; delete from orders where business_id = b;
  update menu_settings set gst_rate = 5, gst_inclusive = false, service_charge = 10, channels = '{"boh":{"on":true,"commission":10},"zomato":{"on":true,"commission":20}}' where business_id = b; end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; it uuid; pr numeric; k jsonb; r jsonb; rep jsonb; begin
  select id, price into it, pr from menu_items where business_id = b and available and combo is null and options = '[]'::jsonb order by price limit 1;
  k := pos_kot(b, jsonb_build_object('channel', 'boh', 'channel_ref', 'b-1001', 'items', jsonb_build_array(jsonb_build_object('item_id', it, 'qty', 2))));
  assert k->>'label' = 'Back of House Co #B-1001', k::text;
  begin perform pos_kot(b, jsonb_build_object('channel', 'boh', 'channel_ref', 'B-1001', 'items', jsonb_build_array(jsonb_build_object('item_id', it)))); assert false;
  exception when others then assert sqlerrm = 'Back of House Co order B-1001 is already in the POS', sqlerrm; end;
  r := pos_channel_bill(b, jsonb_build_object('ref', k->>'ref'));
  -- own GST stays (5% of 2 x price), no service charge; commission 10% + 18% GST
  assert (r->>'service')::numeric = 0 and (r->>'tax')::numeric = round(2 * pr * 0.05, 2) and (r->>'total')::numeric = round(2 * pr * 1.05), r::text;
  assert (r->>'commission')::numeric = round((r->>'total')::numeric * 0.1 * 1.18, 2) and r->'payments'->0->>'mode' = 'boh', r::text;
  -- Zomato still bills without GST
  k := pos_kot(b, jsonb_build_object('channel', 'zomato', 'channel_ref', 'Z-77', 'items', jsonb_build_array(jsonb_build_object('item_id', it))));
  r := pos_channel_bill(b, jsonb_build_object('ref', k->>'ref'));
  assert (r->>'tax')::numeric = 0 and (r->>'total')::numeric = round(pr), r::text;
  rep := pos_channel_report(b, current_date - 1, current_date + 1);
  assert rep->'range'->'boh' is not null and rep->'pending'->'boh' is not null, rep::text;
  assert pos_channel_settle(b, 'boh', current_date + 1) = 1;
end $$;
reset role;
do $$ declare r jsonb; begin
  insert into channel_links (business_id, channel, outlet_id) values (current_setting('t.b')::uuid, 'boh', 'BOH-OUT-1') on conflict do nothing;
  r := channel_inbox_add('boh', 'order', 'BOH-OUT-1', 'BX-1', 'Neha', 200, '[]', '', '{}');
  assert (r->>'business')::uuid = current_setting('t.b')::uuid, r::text;
  delete from channel_links where channel = 'boh'; delete from channel_inbox where channel = 'boh';
  update menu_settings set service_charge = 0 where business_id = current_setting('t.b')::uuid;
end $$;
\echo test_boh_partner PASSED
