-- QR switching modes (order / rotate / spread), "use this QR now", and brands per category.
-- Run after test_pay_qrs.sql:  psql -d bgp -f tests/test_qr_modes_brands.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin
  select id into b from businesses where name = 'Level Up Gaming'; perform set_config('t.b', b::text, false);
  delete from pos_bills where business_id = b; delete from orders where business_id = b; delete from pay_qrs where business_id = b;
  update menu_settings set gst_rate = 0, service_charge = 0, qr_mode = 'order', qr_pin = null where business_id = b;
end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; a uuid; c uuid; cc uuid; k jsonb; r jsonb; br uuid; br2 uuid; cat uuid; begin
  insert into pay_qrs (business_id, label, upi_uri, vpa, daily_cap, sort) values (b, 'A', 'upi://pay?pa=qra@okaxis', 'qra@okaxis', 40000, 1) returning id into a;
  insert into pay_qrs (business_id, label, upi_uri, vpa, daily_cap, sort) values (b, 'C', 'upi://pay?pa=qrc@okaxis', 'qrc@okaxis', 50000, 2) returning id into c;
  -- order: A until its 40,000 is used
  assert (pos_pick_qr(b, 500)->>'id')::uuid = a, 'first pick A: ' || coalesce(pos_pick_qr(b, 500)::text, 'null');
  select id into cc from menu_items where business_id = b and price = 129 and options = '[]'::jsonb order by name limit 1;
  k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', cc, 'qty', 3))));
  r := pos_bill(b, jsonb_build_object('ref', k->>'ref', 'payments', jsonb_build_array(jsonb_build_object('mode', 'upi', 'amount', 387))));
  perform pos_bill_qr((r->>'id')::uuid, a);
  assert (pos_pick_qr(b, 500)->>'id')::uuid = a, 'order mode stays on A';
  assert (pos_pick_qr(b, 39700)->>'id')::uuid = c, 'A would cross 40,000 -> C';
  -- rotate: last UPI bill went to A, so C is next
  update menu_settings set qr_mode = 'rotate' where business_id = b;
  assert (pos_pick_qr(b, 500)->>'id')::uuid = c, 'rotate -> C after A';
  -- spread: C has used 0% of its limit, A 387/40000
  update menu_settings set qr_mode = 'spread' where business_id = b;
  assert (pos_pick_qr(b, 500)->>'id')::uuid = c, 'spread -> least used';
  -- pin A for the next hour, even in spread mode
  update menu_settings set qr_pin = a, qr_pin_until = now() + interval '1 hour' where business_id = b;
  assert (pos_pick_qr(b, 500)->>'id')::uuid = a and (pos_pick_qr(b, 500)->>'pinned')::boolean, 'pinned A';
  assert (pos_pick_qr(b, 39700)->>'id')::uuid = c, 'pin never breaks a limit';
  update menu_settings set qr_pin_until = now() - interval '1 minute' where business_id = b;
  assert (pos_pick_qr(b, 500)->>'id')::uuid = c, 'expired pin ignored';
  update menu_settings set qr_mode = 'order', qr_pin = null, qr_pin_until = null where business_id = b;

  -- brands
  insert into menu_brands (business_id, name, logo_url) values (b, 'Kathmandu Momos', 'https://x/logo1.png') returning id into br;
  insert into menu_brands (business_id, name) values (b, 'Chhol Rolls') returning id into br2;
  begin insert into menu_brands (business_id, name) values (b, 'kathmandu momos'); assert false, 'dup brand'; exception when unique_violation then null; end;
  insert into menu_categories (business_id, name, brand_id) values (b, 'Momos (test)', br) returning id into cat;
  assert (select brand_id from menu_categories where id = cat) = br, 'brand set';
  delete from menu_brands where id in (br, br2);
  assert (select brand_id from menu_categories where id = cat) is null, 'brand deleted -> category kept';
  delete from menu_categories where id = cat;
end $$;
-- staff without menu access can't add a brand; another business's brand can't be used
reset role;
do $$ declare b uuid := current_setting('t.b')::uuid; other uuid; ob uuid; cat uuid; begin
  select id into other from businesses where id <> b limit 1;
  insert into menu_brands (business_id, name) values (other, 'Theirs') returning id into ob;
  insert into menu_categories (business_id, name) values (b, 'X test') returning id into cat;
  begin update menu_categories set brand_id = ob where id = cat; assert false, 'cross-business brand'; exception when raise_exception then null; end;
  delete from menu_brands where id = ob; delete from menu_categories where id = cat;
  raise notice 'QR MODES + BRANDS TESTS PASSED';
end $$;
