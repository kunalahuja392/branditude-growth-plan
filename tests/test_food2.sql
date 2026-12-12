-- Food delivery part 2: dish options priced on the server, scheduled orders (also while closed), WhatsApp payloads,
-- all-restaurants listing. Run after tests/test_food.sql:  psql -d bgp -f tests/test_food2.sql  → "FOOD2 TESTS PASSED"
\set ON_ERROR_STOP 1
select set_config('t.biz', (select id::text from businesses where name = 'Spice Hub Test'), false);
select set_config('t.by', (select id::text from menu_items where name = 'Chicken Biryani' and business_id = current_setting('t.biz')::uuid), false);
select set_config('t.pr', (select id::text from menu_items where name = 'Paneer Roll' and business_id = current_setting('t.biz')::uuid), false);
-- Biryani gets Size (Half +0 / Full +80, pick 1) and Add-ons (Raita +30, Extra gravy +20, up to 2)
update menu_items set options = '[{"n":"Size","min":1,"max":1,"c":[{"n":"Half","p":0},{"n":"Full","p":80}]},{"n":"Add-ons","min":0,"max":2,"c":[{"n":"Raita","p":30},{"n":"Extra gravy","p":20}]}]'
 where id = current_setting('t.by')::uuid;
update fd_settings set fee_to_customer = false, open_time = '00:00', close_time = '23:59', closed_days = '{}', schedule_on = true, schedule_days = 2, on_market = true where subdomain = 'spicehubtest';

set role anon; select set_config('request.jwt.claim.sub', '', false);
do $$ declare q jsonb; begin
  assert (fd_store('spicehubtest')->'items'->0->'options'->0->>'n') = 'Size', 'options in store';
  -- Full + Raita + Extra gravy = 250 + 80 + 30 + 20 = 380 × 2
  q := fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod',
        'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.by'), 'qty', 2, 'o', '[[0,1],[1,0],[1,1]]'::jsonb))));
  assert (q->>'subtotal')::numeric = 760 and q->'lines'->0->>'name' = 'Chicken Biryani (Full, Raita, Extra gravy)' and (q->'lines'->0->>'price')::numeric = 380, q::text;
  begin perform fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.by'), 'qty', 1))));
    assert false, 'size is required'; exception when raise_exception then null; end;
  begin perform fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.by'), 'qty', 1, 'o', '[[0,0],[0,1]]'::jsonb))));
    assert false, 'only one size'; exception when raise_exception then null; end;
  begin perform fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.by'), 'qty', 1, 'o', '[[0,5]]'::jsonb))));
    assert false, 'unknown choice'; exception when raise_exception then null; end;
  -- schedule: too soon / too far / fine
  assert fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'when', now() + interval '10 minutes', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.pr')))))->>'error' = 'Pick a later time.';
  assert fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'when', now() + interval '5 days', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.pr')))))->>'error' like 'You can order up to 2 days%';
  assert fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'when', now() + interval '3 hours', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.pr')))))->>'error' is null;
  -- all-restaurants listing, search by dish
  assert jsonb_array_length(fd_market('{}')) >= 1;
  q := fd_market(jsonb_build_object('q', 'biryani', 'lat', 21.1458, 'lng', 79.1170));
  assert q->0->>'sub' = 'spicehubtest' and q->0->'dishes'->0->>'name' = 'Chicken Biryani' and (q->0->>'deliverable')::boolean and q->0->>'offer' like '20% OFF%', q::text;
  assert jsonb_array_length(fd_market(jsonb_build_object('q', 'sushi'))) = 0;
end $$;
reset role;

-- closed now, but a scheduled order is accepted; options stored on the order
update fd_settings set open_time = (now() at time zone 'Asia/Kolkata' + interval '2 hours')::time, close_time = (now() at time zone 'Asia/Kolkata' + interval '4 hours')::time where subdomain = 'spicehubtest';
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f002', false);
do $$ declare o jsonb; r record; begin
  begin perform fd_place_order(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.pr')))));
    assert false, 'closed now'; exception when raise_exception then null; end;
  o := fd_place_order(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'when', now() + interval '3 hours',
        'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.by'), 'qty', 1, 'o', '[[0,1],[1,0]]'::jsonb))));
  select * into r from orders where id = (o->>'id')::uuid;
  assert r.scheduled_for is not null and r.table_label like 'Pickup · %' and r.subtotal = 360, row_to_json(r)::text;
  assert (select options->0->>'c' from order_items where order_id = r.id) = 'Full' and (select name from order_items where order_id = r.id) = 'Chicken Biryani (Full, Raita)';
  assert (fd_order(r.id, r.token)->>'scheduled_for') is not null;
  perform set_config('t.o3', r.id::text, false);
end $$;
reset role;

-- WhatsApp payloads
update businesses set phone = '919811111111' where id = current_setting('t.biz')::uuid;
do $$ declare m jsonb; begin
  m := fd_wa_payload(current_setting('t.o3')::uuid, 'new_order');
  assert m->>'template' = 'fd_new_order' and m->>'phone' = '919811111111' and m->'params'->>2 like '1 x Chicken Biryani (Full, Raita)%' and m->'params'->>3 like '₹%pickup, cash, for %', m::text;
  update orders set status = 'preparing', accepted_at = now(), prep_minutes = 20 where id = current_setting('t.o3')::uuid;
  m := fd_wa_payload(current_setting('t.o3')::uuid, 'accepted');
  assert m->>'template' = 'fd_order_update' and m->>'phone' = '919800000001' and m->'params'->>2 like 'confirmed and being prepared, for %' and m->'params'->>3 like '%/r/spicehubtest#track=%', m::text;
  assert fd_wa_payload(current_setting('t.o3')::uuid, 'ready')->'params'->>2 = 'ready for pickup';
  assert fd_wa_payload(current_setting('t.o3')::uuid, 'something')->>'skip' is not null;
  update fd_settings set wa_updates = false where subdomain = 'spicehubtest';
  assert fd_wa_payload(current_setting('t.o3')::uuid, 'ready')->>'skip' = 'Customer updates are off';
  update fd_settings set wa_updates = true where subdomain = 'spicehubtest';
end $$;
select 'FOOD2 TESTS PASSED';
