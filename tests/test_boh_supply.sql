-- Back of House Co supplies: catalogue (staff only), restaurant orders with server prices, min order and fees,
-- cancel, status by staff, "received" adds stock as an Inventory purchase with unit conversion, links remembered.
-- Run after test_inventory.sql:  psql -d bgp -f tests/test_boh_supply.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin select id into b from businesses where name = 'Level Up Gaming'; perform set_config('t.b', b::text, false);
  delete from sup_orders; delete from sup_links; delete from sup_products; delete from inv_purchases where business_id = b; delete from inv_items where business_id = b;
  update settings set value = '{"active": true, "name": "Back of House Co", "phone": "919999999999", "min_order": 500, "delivery_fee": 50, "free_above": 2000}' where key = 'boh_supply'; end $$;

-- restaurant owner can't edit the catalogue; staff can
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ begin
  begin insert into sup_products (name, price) values ('Hack', 1); assert false, 'owner insert'; exception when insufficient_privilege then null; when others then assert sqlerrm like '%row-level security%', sqlerrm; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into sup_products (name, category, unit, pack_size, price, gst_rate, min_qty) values
  ('Paneer (Amul)', 'Dairy', 'kg', 1, 360, 5, 2), ('Refined oil 15 L tin', 'Oil', 'l', 15, 2100, 5, 1), ('Takeaway box 500 ml (pack of 50)', 'Packaging', 'pcs', 50, 250, 18, 1);
insert into sup_products (name, unit, price, in_stock) values ('Saffron', 'g', 900, false);

select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; pan uuid; oil uuid; box uuid; saf uuid; o jsonb; o2 jsonb; pur jsonb; mygrams uuid; r jsonb; begin
  select id into pan from sup_products where name like 'Paneer%'; select id into oil from sup_products where name like 'Refined%';
  select id into box from sup_products where name like 'Takeaway%'; select id into saf from sup_products where name = 'Saffron';
  assert (select count(*) from sup_products) = 4, 'catalogue visible';
  begin perform sup_place_order(b, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('product_id', pan, 'qty', 1)))); assert false;
  exception when others then assert sqlerrm like 'Minimum 2 packs%', sqlerrm; end;
  begin perform sup_place_order(b, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('product_id', saf, 'qty', 1)))); assert false;
  exception when others then assert sqlerrm like '%out of stock%', sqlerrm; end;
  begin perform sup_place_order(b, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('product_id', box, 'qty', 1)))); assert false;
  exception when others then assert sqlerrm like 'Minimum order is Rs 500%', sqlerrm; end;
  -- 2 kg paneer 720 + 1 oil tin 2100 + 2 box packs 500 = 3320 → free delivery; GST 36 + 105 + 90 = 231
  o := sup_place_order(b, jsonb_build_object('pay_mode', 'upi', 'note', 'Back gate', 'lines', jsonb_build_array(
         jsonb_build_object('product_id', pan, 'qty', 2), jsonb_build_object('product_id', oil, 'qty', 1), jsonb_build_object('product_id', box, 'qty', 2), jsonb_build_object('product_id', saf, 'qty', 0))));
  assert (o->>'subtotal')::numeric = 3320 and (o->>'gst')::numeric = 231 and (o->>'delivery_fee')::numeric = 0 and (o->>'total')::numeric = 3551 and jsonb_array_length(o->'lines') = 3, o::text;
  assert (o->>'deliver_on')::date = (now() at time zone 'Asia/Kolkata')::date + 1;
  -- small order pays delivery
  o2 := sup_place_order(b, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('product_id', pan, 'qty', 2))));
  assert (o2->>'delivery_fee')::numeric = 50 and (o2->>'total')::numeric = 806, o2::text;
  perform sup_cancel_order((o2->>'id')::uuid, 'Ordered twice');
  assert (select status from sup_orders where id = (o2->>'id')::uuid) = 'cancelled';
  begin perform sup_receive((o->>'id')::uuid, '[]'); assert false; exception when others then assert sqlerrm like 'You can mark it received%', sqlerrm; end;
  begin perform sup_set_status((o->>'id')::uuid, 'dispatched', null); assert false; exception when others then assert sqlerrm like '%Not allowed%', sqlerrm; end;
  perform set_config('t.o', o->>'id', false);
  -- the restaurant already counts oil in ml
  mygrams := inv_item_save(b, '{"name":"Sunflower oil","unit":"ml","opening":1000}'); perform set_config('t.oilitem', mygrams::text, false);
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin perform sup_set_status(current_setting('t.o')::uuid, 'dispatched', true); assert (select status from sup_orders where id = current_setting('t.o')::uuid) = 'dispatched'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; pur jsonb; oilitem uuid := current_setting('t.oilitem')::uuid; begin
  -- received: paneer short by 1 pack, oil linked to the ml stock item, boxes as ordered
  pur := sup_receive(current_setting('t.o')::uuid, jsonb_build_array(jsonb_build_object('i', 0, 'qty', 1), jsonb_build_object('i', 1, 'inv_item_id', oilitem)));
  assert (select qty from inv_items where id = oilitem) = 16000, 'oil 15 l added as ml';
  assert (select round(cost, 2) from inv_items where id = oilitem) = 0.14, (select cost from inv_items where id = oilitem)::text;
  assert (select qty from inv_items where business_id = b and name = 'Paneer (Amul)') = 1 and (select cost from inv_items where business_id = b and name = 'Paneer (Amul)') = 360;
  assert (select qty from inv_items where business_id = b and name like 'Takeaway%') = 100;
  assert (select vendor_name || ' ' || bill_no || ' ' || paid from inv_purchases where id = (pur->>'id')::uuid) like 'Back of House Co BOH-% true';
  assert (select status from sup_orders where id = current_setting('t.o')::uuid) = 'delivered' and (select count(*) from sup_links where business_id = b) = 3;
  begin perform sup_receive(current_setting('t.o')::uuid, '[]'); assert false; exception when others then assert sqlerrm like 'Already received%', sqlerrm; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin assert (select count(*) from sup_orders) = 0, 'outsider sees no orders';
  begin perform sup_receive(current_setting('t.o')::uuid, '[]'); assert false; exception when others then assert sqlerrm like '%Not allowed%', sqlerrm; end; end $$;
reset role;
\echo test_boh_supply PASSED
