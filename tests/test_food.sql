-- Food delivery division: setup fee on sign-up / upgrade, store goes live when paid, apps queued,
-- quote (distance, fees, coupon, GST, convenience fee), place order (COD + online), POS bill + customer list,
-- restaurant moves (accept → ready → out → delivered), cash collected on delivery, reject paid order → refund due, money summary.
-- Run after the migrations (no other test data needed): psql -d bgp -f tests/test_food.sql  → ends with "FOOD TESTS PASSED"
\set ON_ERROR_STOP 1
insert into auth.users (id, email, phone) values
  ('00000000-0000-0000-0000-00000000f001', 'spice@example.test', null),
  ('00000000-0000-0000-0000-00000000f002', null, '919800000001'),
  ('00000000-0000-0000-0000-00000000f003', null, '919800000002')
on conflict do nothing;
insert into profiles (id, role, email) values ('00000000-0000-0000-0000-00000000f001', 'business', 'spice@example.test') on conflict (id) do update set role = 'business';
insert into profiles (id, role) values ('00000000-0000-0000-0000-00000000f002', 'customer'), ('00000000-0000-0000-0000-00000000f003', 'customer') on conflict do nothing;
delete from businesses where name = 'Spice Hub Test';
insert into businesses (slug, name, category_id, owner_id, phone, city, package_id, billing, status)
values ('spice-hub-test', 'Spice Hub Test', (select id from categories where slug = 'cafe-restaurant'), '00000000-0000-0000-0000-00000000f001', '919811111111', 'Nagpur',
        (select id from packages where slug = 'food-web'), 'monthly', 'pending_payment');
select set_config('t.biz', (select id::text from businesses where name = 'Spice Hub Test'), false);
insert into business_members (business_id, user_id, role) values (current_setting('t.biz')::uuid, '00000000-0000-0000-0000-00000000f001', 'owner');

-- 1. quote shows the setup line; a plan payment made later adds the setup still owed
do $$ declare q jsonb; p record; begin
  q := quote((select id from packages where slug = 'food-web'), 'monthly', '{}', null, null);
  assert (q->>'setup')::numeric = 6999 and (q->>'subtotal')::numeric = 6999 + 2999, q::text;
  insert into payments (business_id, kind, description, amount, gst, total, meta)
  values (current_setting('t.biz')::uuid, 'subscription', 'Plan: Online Ordering (monthly)', 2999, 0, 2999, jsonb_build_object('package_id', (select id from packages where slug = 'food-web'), 'billing', 'monthly'))
  returning * into p;
  assert p.amount = 2999 + 6999 and (p.meta->>'setup_fee')::numeric = 6999, 'setup added: ' || row_to_json(p)::text;
  perform apply_payment(p.id, true, null);
  assert (select setup_paid from businesses where id = current_setting('t.biz')::uuid) = 6999, 'setup recorded';
  assert (select live from fd_settings where business_id = current_setting('t.biz')::uuid), 'store live after setup paid';
  assert (select status from businesses where id = current_setting('t.biz')::uuid) = 'active';
  assert not exists (select 1 from fd_app_builds where business_id = current_setting('t.biz')::uuid), 'no apps on the web plan';
  -- renewal on the same plan: no setup again
  insert into payments (business_id, kind, description, amount, gst, total, meta)
  values (current_setting('t.biz')::uuid, 'subscription', 'Renew', 2999, 0, 2999, jsonb_build_object('package_id', (select id from packages where slug = 'food-web'), 'billing', 'monthly')) returning * into p;
  assert p.amount = 2999, 'renewal has no setup';
  delete from payments where id = p.id;
  -- upgrade to apps: only the difference (29,999 − 6,999 = 23,000)
  insert into payments (business_id, kind, description, amount, gst, total, meta)
  values (current_setting('t.biz')::uuid, 'subscription', 'Plan: Online Ordering + Apps (monthly)', 2999, 0, 2999, jsonb_build_object('package_id', (select id from packages where slug = 'food-app'), 'billing', 'monthly')) returning * into p;
  assert p.amount = 2999 + 23000, 'upgrade difference: ' || p.amount;
  perform apply_payment(p.id, true, null);
  assert (select setup_paid from businesses where id = current_setting('t.biz')::uuid) = 29999;
  assert (select count(*) from fd_app_builds where business_id = current_setting('t.biz')::uuid and status = 'queued') = 2, 'android + ios queued';
end $$;

-- 2. owner sets up the store
insert into menu_settings (business_id, gst_rate, gst_inclusive) values (current_setting('t.biz')::uuid, 5, false) on conflict (business_id) do update set gst_rate = 5, gst_inclusive = false;
insert into menu_items (business_id, name, price, food_type, bestseller) values
  (current_setting('t.biz')::uuid, 'Chicken Biryani', 250, 'nonveg', true), (current_setting('t.biz')::uuid, 'Paneer Roll', 120, 'veg', false), (current_setting('t.biz')::uuid, 'Gulab Jamun', 60, 'veg', false);
select set_config('t.by', (select id::text from menu_items where name = 'Chicken Biryani' and business_id = current_setting('t.biz')::uuid), false);
select set_config('t.pr', (select id::text from menu_items where name = 'Paneer Roll' and business_id = current_setting('t.biz')::uuid), false);
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f001', false);
do $$ declare s jsonb; begin
  s := fd_settings_save(current_setting('t.biz')::uuid, jsonb_build_object('subdomain', 'spicehubtest', 'open_time', '00:00', 'close_time', '23:59', 'closed_days', '[]'::jsonb,
    'lat', 21.1458, 'lng', 79.0882, 'radius_km', 6, 'fee_base', 30, 'fee_base_km', 2, 'fee_per_km', 10, 'packaging_fee', 10, 'delivery_by', 'own', 'cod_on', true, 'min_order', 100));
  assert s->>'subdomain' = 'spicehubtest' and s->>'store_url' like '%/r/spicehubtest', s::text;
  begin perform fd_settings_save(current_setting('t.biz')::uuid, jsonb_build_object('gateway', 'own_razorpay')); assert false, 'own gateway without keys';
  exception when raise_exception then null; end;
  perform fd_keys_save(current_setting('t.biz')::uuid, 'razorpay', 'rzp_live_abc12345', 'secret', '');
  s := fd_settings_get(current_setting('t.biz')::uuid);
  assert s->'keys'->'razorpay'->>'key_id' = 'rzp_live…' and (s->'keys'->'razorpay'->>'set')::boolean and s::text not like '%"secret"%', 'key masked: ' || (s->'keys')::text;
  perform fd_keys_save(current_setting('t.biz')::uuid, 'razorpay', '', '', '');
end $$;
-- keys never readable from the app
do $$ begin begin perform 1 from fd_keys; assert false, 'fd_keys readable'; exception when insufficient_privilege then null; end; end $$;
insert into fd_coupons (business_id, code, kind, value, max_off, min_order, first_order) values (current_setting('t.biz')::uuid, 'WELCOME20', 'percent', 20, 60, 200, true);
reset role;

-- 3. public store + quote (anon)
set role anon; select set_config('request.jwt.claim.sub', '', false);
do $$ declare st jsonb; q jsonb; begin
  st := fd_store('spicehubtest');
  assert (st->>'live')::boolean and jsonb_array_length(st->'items') = 3 and st->'coupons'->0->>'code' = 'WELCOME20', st::text;
  assert fd_store('nope') is null;
  -- 2 biryani + 1 roll = 620; ~2.98 km away → 30 + 0.98×10 = 39.8 → 40; packaging 10; GST 5% on 630 = 31.5; total 701.5 → 702
  q := fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'delivery', 'pay', 'cod', 'lat', 21.1458, 'lng', 79.1170,
        'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.by'), 'qty', 2), jsonb_build_object('id', current_setting('t.pr'), 'qty', 1))));
  assert (q->>'subtotal')::numeric = 620 and (q->>'delivery_fee')::numeric = 40 and (q->>'packaging_fee')::numeric = 10 and (q->>'tax')::numeric = 31.5 and (q->>'total')::numeric = 702 and q->>'error' is null, q::text;
  q := fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'delivery', 'pay', 'cod', 'lat', 21.30, 'lng', 79.30, 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.pr'), 'qty', 1))));
  assert q->>'error' like '%deliver up to%', 'too far: ' || q::text;
  q := fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.pr'), 'qty', 0))));
  assert q->>'error' is null and (q->>'subtotal')::numeric = 120, 'qty floors at 1: ' || q::text;
  begin perform fd_place_order(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.pr'))))); assert false, 'anon ordered';
  exception when insufficient_privilege or raise_exception then null; end;
end $$;
reset role;

-- 4. customer A: COD delivery with first-order coupon
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f002', false);
do $$ declare o jsonb; r record; bill record; begin
  o := fd_place_order(jsonb_build_object('sub', 'spicehubtest', 'mode', 'delivery', 'pay', 'cod', 'coupon', 'welcome20', 'name', 'Amit', 'note', 'Less spicy',
    'lat', 21.1458, 'lng', 79.1170, 'address', jsonb_build_object('line', '12 Bajaj Nagar, Nagpur', 'lat', 21.1458, 'lng', 79.1170),
    'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.by'), 'qty', 2), jsonb_build_object('id', current_setting('t.pr'), 'qty', 1))));
  select * into r from orders where id = (o->>'id')::uuid;
  -- 620 − 20% capped at 60 = 560 + 10 = 570, GST 28.5, + delivery 40 = 638.5 → 639
  assert r.status = 'new' and r.source = 'online' and r.kind = 'delivery' and r.discount = 60 and r.total = 639 and r.pay_status = 'cod' and r.platform_fee = 0, row_to_json(r)::text;
  assert r.customer_phone = '919800000001' and r.delivery_by = 'own', 'phone from login';
  assert r.bill_id is not null and not exists (select 1 from pos_bills where id = r.bill_id), 'customer must not read POS bills';
  assert jsonb_array_length(fd_my_orders('spicehubtest')) = 1;
  assert exists (select 1 from fd_addresses where user_id = auth.uid()), 'address saved';
  -- first-order coupon can't be used again
  assert fd_quote(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'cod', 'coupon', 'WELCOME20', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.by'), 'qty', 1))))->>'coupon_message' like '%first order%';
  perform set_config('t.o1', o->>'id', false);
  begin perform fd_set_status((o->>'id')::uuid, 'preparing'); assert false, 'customer moved order'; exception when raise_exception then null; end;
end $$;
reset role;
do $$ declare bill record; begin
  select * into bill from pos_bills where id = (select bill_id from orders where id = current_setting('t.o1')::uuid);
  assert bill.status = 'unpaid' and bill.total = 639 and bill.kind = 'delivery' and bill.table_label like 'Online #%', 'POS bill: ' || row_to_json(bill)::text;
  assert (select used from fd_coupons where code = 'WELCOME20') = 1, 'coupon counted';
  assert exists (select 1 from customers where business_id = current_setting('t.biz')::uuid and phone = '919800000001' and 'online' = any(tags)), 'customer list'; end $$;

-- 5. restaurant moves it; cash collected on delivery; the old kitchen board can't touch online orders directly
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f001', false);
do $$ declare oid1 uuid := current_setting('t.o1')::uuid; n int; begin
  update orders set status = 'served' where id = current_setting('t.o1')::uuid; get diagnostics n = row_count;
  assert n = 0, 'direct update of an online order must be blocked';
  perform fd_set_status(oid1, 'preparing', 25);
  perform fd_set_status(oid1, 'ready');
  perform fd_set_status(oid1, 'out_for_delivery', null, '', jsonb_build_object('name', 'Ravi', 'phone', '9822222222'));
  assert (select rider_name from orders where id = current_setting('t.o1')::uuid) = 'Ravi';
  perform fd_set_status(oid1, 'delivered');
  assert (select status from pos_bills where id = (select bill_id from orders where id = current_setting('t.o1')::uuid)) = 'paid', 'cash on delivery paid the bill';
  assert (select payments->0->>'mode' from pos_bills where id = (select bill_id from orders where id = current_setting('t.o1')::uuid)) = 'cash';
end $$;
reset role;

-- 6. customer B: online payment via Branditude gateway (4%), paid, then restaurant rejects → refund due, bill void
update fd_settings set fee_to_customer = true where subdomain = 'spicehubtest';
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f003', false);
do $$ declare o jsonb; r record; begin
  o := fd_place_order(jsonb_build_object('sub', 'spicehubtest', 'mode', 'pickup', 'pay', 'online', 'items', jsonb_build_array(jsonb_build_object('id', current_setting('t.by'), 'qty', 1))));
  select * into r from orders where id = (o->>'id')::uuid;
  -- 250 + 10 = 260 + 13 GST = 273, +4% convenience 10.92 = 283.92 → 284
  assert r.status = 'pending_payment' and r.pay_status = 'pending' and r.gateway = 'branditude_razorpay' and r.convenience_fee = 10.92 and r.total = 284 and r.platform_fee = 11.36, row_to_json(r)::text;
  perform set_config('t.o2', o->>'id', false);
end $$;
reset role;
do $$ declare oid2 uuid := current_setting('t.o2')::uuid; begin
  update orders set gw_order = 'order_X' where id = current_setting('t.o2')::uuid;
  begin perform fd_mark_paid(oid2, 'order_X', 'pay_1', 100); assert false, 'wrong amount'; exception when raise_exception then null; end;
  perform fd_mark_paid(oid2, 'order_X', 'pay_1', 28400);
  assert (select status from orders where id = current_setting('t.o2')::uuid) = 'new';
  assert (select status from pos_bills where id = (select bill_id from orders where id = current_setting('t.o2')::uuid)) = 'paid';
  assert (fd_mark_paid(oid2, 'order_X', 'pay_1', 28400)->>'already')::boolean, 'idempotent';
end $$;
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f001', false);
do $$ declare x jsonb; m jsonb; begin
  x := fd_set_status(current_setting('t.o2')::uuid, 'rejected', null, 'Out of chicken');
  assert (x->>'refund')::boolean, x::text;
  assert (select pay_status from orders where id = current_setting('t.o2')::uuid) = 'refund_due';
  assert (select status from pos_bills where id = (select bill_id from orders where id = current_setting('t.o2')::uuid)) = 'void', 'rejected order not in sales';
  m := fd_money(current_setting('t.biz')::uuid);
  assert (m->'period'->>'orders')::int = 1 and (m->'period'->>'sales')::numeric = 639 and (m->>'refund_due')::numeric = 284, m::text;
end $$;
reset role;

-- 7. unpaid online orders expire after 30 minutes
do $$ declare o uuid; begin
  update orders set status = 'pending_payment', pay_status = 'pending', created_at = now() - interval '31 minutes' where id = current_setting('t.o2')::uuid;
  update pos_bills set status = 'unpaid' where id = (select bill_id from orders where id = current_setting('t.o2')::uuid);
  assert fd_expire_unpaid() = 1;
  assert (select status from orders where id = current_setting('t.o2')::uuid) = 'cancelled';
end $$;
select 'FOOD TESTS PASSED';
