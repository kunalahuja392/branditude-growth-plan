-- Inventory (recipes auto-deduct on KOT, cancel adds back, purchases with expiry lots FIFO, wastage, stock count),
-- menu insights + combos (combo deducts its parts), QR specials, call waiter.
-- Run after test_channel_inbox.sql:  psql -d bgp -f tests/test_inventory.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; c1 uuid; c2 uuid; begin
  select id into b from businesses where name = 'Level Up Gaming'; perform set_config('t.b', b::text, false);
  delete from pos_bills where business_id = b; delete from orders where business_id = b; delete from inv_items where business_id = b; delete from inv_purchases where business_id = b; delete from inv_vendors where business_id = b; delete from table_calls where business_id = b;
  delete from menu_items where business_id = b and (name like 'T·%' or combo is not null); delete from menu_categories where business_id = b and name in ('T·Mains','T·Drinks','Combos & specials');
  insert into menu_categories (business_id, name) values (b, 'T·Mains') returning id into c1;
  insert into menu_categories (business_id, name) values (b, 'T·Drinks') returning id into c2;
  insert into menu_items (business_id, category_id, name, price, food_type, created_at) values
    (b, c1, 'T·Paneer Tikka', 260, 'veg', now() - interval '20 days'), (b, c1, 'T·Dal Makhani', 220, 'veg', now() - interval '20 days'),
    (b, c2, 'T·Cold Coffee', 140, 'veg', now() - interval '20 days'), (b, c1, 'T·Veg Biryani', 240, 'veg', now() - interval '20 days');
  update menu_settings set gst_rate = 0, service_charge = 0 where business_id = b;
end $$;

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; paneer uuid; milk uuid; pt uuid; dal uuid; cc uuid; bir uuid; k jsonb; r jsonb; rep jsonb; it jsonb; ins jsonb; cmb uuid; oi uuid; i int; begin
  select id into pt from menu_items where business_id = b and name = 'T·Paneer Tikka'; select id into dal from menu_items where business_id = b and name = 'T·Dal Makhani';
  select id into cc from menu_items where business_id = b and name = 'T·Cold Coffee'; select id into bir from menu_items where business_id = b and name = 'T·Veg Biryani';
  paneer := inv_item_save(b, '{"name":"Paneer","unit":"kg","min_qty":2,"cost":320,"shelf_days":3,"opening":5}');
  milk := inv_item_save(b, '{"name":"Milk","unit":"l","min_qty":1,"cost":60,"opening":10}');
  begin perform inv_item_save(b, '{"name":"paneer","unit":"kg"}'); assert false, 'dup'; exception when others then assert sqlerrm like 'You already have%', sqlerrm; end;
  assert inv_recipe_save(b, pt, jsonb_build_array(jsonb_build_object('inv_item_id', paneer, 'qty', 0.2))) = 1;
  perform inv_recipe_save(b, cc, jsonb_build_array(jsonb_build_object('inv_item_id', milk, 'qty', 0.3)));
  -- KOT deducts by recipe; cancelling adds back
  k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', pt, 'qty', 3), jsonb_build_object('item_id', cc, 'qty', 2))));
  assert (select qty from inv_items where id = paneer) = 4.4, (select qty from inv_items where id = paneer)::text;
  assert (select qty from inv_items where id = milk) = 9.4;
  select id into oi from order_items where order_id = (k->>'order_id')::uuid and item_id = pt;
  perform pos_remove_item(oi, 1, 'Customer changed mind');
  assert (select qty from inv_items where id = paneer) = 4.6, 'cancel adds back';
  -- purchase with an expiry: creates the vendor, a lot, updates cost; FIFO uses the earliest expiry first
  r := inv_purchase(b, jsonb_build_object('vendor', 'Shree Dairy', 'bill_no', 'SD-11', 'gst', 18, 'lines',
        jsonb_build_array(jsonb_build_object('item_id', paneer, 'qty', 2, 'unit_cost', 300, 'expires_on', (current_date + 1)::text),
                          jsonb_build_object('name', 'Butter', 'unit', 'kg', 'qty', 1, 'unit_cost', 500))));
  assert (r->>'subtotal')::numeric = 1100 and (select total from inv_purchases where id = (r->>'id')::uuid) = 1118, r::text;
  assert (select cost from inv_items where id = paneer) = 300 and exists (select 1 from inv_items where business_id = b and name = 'Butter' and qty = 1);
  assert (select count(*) from inv_vendors where business_id = b and name = 'Shree Dairy') = 1;
  assert (select count(*) from inv_moves where ref = 'purchase:' || (r->>'id')) = 2;
  k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', pt, 'qty', 5))));
  assert (select qty_left from inv_lots where item_id = paneer and expires_on = current_date + 1) = 1, 'FIFO took the expiring lot first';
  -- wastage and stock count
  begin perform inv_waste(b, milk, 1, ''); assert false, 'reason'; exception when others then assert sqlerrm like 'Say why%', sqlerrm; end;
  perform inv_waste(b, milk, 0.5, 'Spoilt');
  rep := inv_count(b, jsonb_build_array(jsonb_build_object('item_id', milk, 'qty', 8.5)));
  assert (rep->>'changed')::int = 1 and (select qty from inv_items where id = milk) = 8.5, rep::text;
  -- report
  rep := inv_report(b, current_date - 7, current_date);
  select x into it from jsonb_array_elements(rep->'items') x where x->>'name' = 'Paneer';
  assert (it->>'qty')::numeric = 5.6 and (it->>'expiring')::numeric = 1 and not (it->>'low')::boolean and (it->>'used7')::numeric = 1.4, it::text;
  assert jsonb_array_length(rep->'waste') = 1 and jsonb_array_length(rep->'variance') = 1 and (rep->'purchases'->>'count')::int = 1, rep::text;
  -- sales history for insights: cold coffee is a best seller, often with dal; biryani a low seller
  for i in 1..4 loop
    k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', cc, 'qty', 2), jsonb_build_object('item_id', dal, 'qty', 1))));
  end loop;
  k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', bir, 'qty', 1))));
  ins := menu_insights(b, 30);
  assert (ins->'items'->0->>'name') = 'T·Cold Coffee', ins->'items'->0;
  assert exists (select 1 from jsonb_array_elements(ins->'pairs') p where p->>'times' = '4'), ins->'pairs';
  assert exists (select 1 from jsonb_array_elements(ins->'dead_stock') d where d->>'name' = 'Paneer' and (d->>'expiring')::numeric = 1), ins->'dead_stock';
  assert exists (select 1 from jsonb_array_elements(ins->'combos') c where c->>'type' = 'clearance' and c->'items'->0->>'name' = 'T·Paneer Tikka'), ins->'combos';
  assert exists (select 1 from jsonb_array_elements(ins->'combos') c where c->>'type' = 'bundle' and (c->>'compare')::numeric = 360 and (c->>'price')::numeric = 329), ins->'combos';
  -- create a combo: shows as today's special with the struck-out price; selling it deducts its parts
  begin perform menu_combo_create(b, jsonb_build_object('name', 'Solo', 'price', 300, 'items', jsonb_build_array(jsonb_build_object('id', pt)))); assert false, 'one item';
  exception when others then assert sqlerrm like 'A combo needs%', sqlerrm; end;
  cmb := menu_combo_create(b, jsonb_build_object('name', 'Chef''s Special: Paneer + Coffee', 'price', 349, 'special_days', 2,
           'items', jsonb_build_array(jsonb_build_object('id', pt), jsonb_build_object('id', cc))));
  assert (select compare_price from menu_items where id = cmb) = 400 and (select special_until from menu_items where id = cmb) = current_date + 1;
  k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', cmb, 'qty', 2))));
  assert (select qty from inv_items where id = paneer) = 5.2 and (select qty from inv_items where id = milk) = 5.5, 'combo deducts parts';
end $$;

-- QR menu shows the special; guests call a waiter (anon), repeats inside 2 minutes are merged
reset role;
select set_config('t.slug', slug, false) from businesses where id = current_setting('t.b')::uuid;
select set_config('t.tbl', id::text, false) from dining_tables where business_id = current_setting('t.b')::uuid and active order by sort limit 1;
set role anon; select pg_temp.as_user(null);
do $$ declare s text := current_setting('t.slug'); t uuid := current_setting('t.tbl')::uuid; m jsonb; r jsonb; begin
  m := public_menu(s, t);
  assert exists (select 1 from jsonb_array_elements(m->'items') x where (x->>'special')::boolean and (x->>'compare_price')::numeric = 400 and jsonb_array_length(x->'parts') = 2), 'special on QR menu';
  r := call_waiter(s, t, 'water'); assert (r->>'ok')::boolean and r->>'again' is null;
  r := call_waiter(s, t, 'water'); assert (r->>'again')::boolean, 'merged';
  begin perform call_waiter(s, null, 'bill'); assert false, 'no table'; exception when others then assert sqlerrm like 'Scan the QR%', sqlerrm; end;
end $$;
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare c uuid; begin
  select id into c from table_calls where business_id = current_setting('t.b')::uuid and status = 'new';
  perform table_call_done(c); assert (select status from table_calls where id = c) = 'done';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin
  assert (select count(*) from inv_items) = 0 and (select count(*) from table_calls) = 0, 'outsider reads';
  begin perform inv_report(current_setting('t.b')::uuid, current_date, current_date); assert false; exception when others then assert sqlerrm like '%Not allowed%', sqlerrm; end;
  begin perform menu_insights(current_setting('t.b')::uuid, 30); assert false; exception when others then assert sqlerrm like '%Not allowed%', sqlerrm; end;
end $$;
reset role;
\echo test_inventory PASSED
