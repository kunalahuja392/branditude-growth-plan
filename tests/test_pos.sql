-- Restaurant POS: KOT, QR order joins the table, remove item, move table, bill with discount / service / GST / round-off, split pay, unpaid + collect, void.
-- Uses the Level Up Gaming test business (owner club@example.test) with the menu add-on.
\set ON_ERROR_STOP 1
update businesses set addon_modules = array(select distinct unnest(coalesce(addon_modules,'{}') || '{menu}')), status = 'active', subscription_ends = current_date + 30 where name = 'Level Up Gaming';
select set_config('t.biz', (select id::text from businesses where name = 'Level Up Gaming'), false);
select set_config('t.slug', (select slug from businesses where name = 'Level Up Gaming'), false);
delete from pos_bills where business_id = current_setting('t.biz')::uuid;
delete from orders where business_id = current_setting('t.biz')::uuid;
delete from menu_items where business_id = current_setting('t.biz')::uuid;
delete from dining_tables where business_id = current_setting('t.biz')::uuid;
insert into menu_settings (business_id, gst_rate, gst_inclusive, service_charge) values (current_setting('t.biz')::uuid, 5, false, 0)
  on conflict (business_id) do update set gst_rate = 5, gst_inclusive = false, service_charge = 0, ordering_on = true;
insert into menu_items (business_id, name, price, food_type) values (current_setting('t.biz')::uuid, 'Paneer Tikka', 249, 'veg'), (current_setting('t.biz')::uuid, 'Cold Coffee', 129, 'veg'), (current_setting('t.biz')::uuid, 'Fries', 99, 'veg');
insert into dining_tables (business_id, label, sort) values (current_setting('t.biz')::uuid, 'T1', 1), (current_setting('t.biz')::uuid, 'T2', 2);
select set_config('t.t1', (select id::text from dining_tables where label = 'T1' and business_id = current_setting('t.biz')::uuid), false);
select set_config('t.t2', (select id::text from dining_tables where label = 'T2' and business_id = current_setting('t.biz')::uuid), false);
select set_config('t.pt', (select id::text from menu_items where name = 'Paneer Tikka' and business_id = current_setting('t.biz')::uuid), false);
select set_config('t.cc', (select id::text from menu_items where name = 'Cold Coffee' and business_id = current_setting('t.biz')::uuid), false);
select set_config('t.fr', (select id::text from menu_items where name = 'Fries' and business_id = current_setting('t.biz')::uuid), false);

-- outsider can't use the POS
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
do $$ begin begin perform pos_kot(current_setting('t.biz')::uuid, jsonb_build_object('table_id', current_setting('t.t1'), 'items', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.pt'))))); assert false, 'outsider made a KOT'; exception when raise_exception then null; end; end $$;
reset role;

-- owner: KOT 1 on T1 (2 paneer), customer QR order on T1 (1 coffee), KOT 2 (fries, then removed), move T1 -> T2, bill T2
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009d1', false);
do $$ declare b uuid := current_setting('t.biz')::uuid; j jsonb; k2 jsonb; bill jsonb; begin
  j := pos_kot(b, jsonb_build_object('table_id', current_setting('t.t1'), 'items', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.pt'), 'qty', 2, 'note', 'less spicy'))));
  assert (j->>'total')::numeric = 498 and j->>'label' = 'T1', j::text;
  assert (select status from orders where id = (j->>'order_id')::uuid) = 'preparing', 'KOT should show on kitchen board as preparing';
  k2 := pos_kot(b, jsonb_build_object('table_id', current_setting('t.t1'), 'items', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.fr')))));
  perform pos_remove_item((select id from order_items where order_id = (k2->>'order_id')::uuid), null, 'Customer changed mind');
  assert (select status from orders where id = (k2->>'order_id')::uuid) = 'cancelled', 'empty KOT should be cancelled';
end $$;
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false);
select place_order(current_setting('t.slug'), current_setting('t.t1')::uuid, jsonb_build_array(jsonb_build_object('id', current_setting('t.cc'), 'qty', 1)), 'Riya', '9876500000', '') \g /dev/null
reset role;
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009d1', false);
do $$ declare b uuid := current_setting('t.biz')::uuid; bill jsonb; begin
  perform pos_move(b, current_setting('t.t1')::uuid, current_setting('t.t2')::uuid);
  begin perform pos_bill(b, jsonb_build_object('table_id', current_setting('t.t1'))); assert false, 'T1 should be empty after move'; exception when raise_exception then null; end;
  -- 498 + 129 = 627, 10% off = 62.70 -> 564.30, GST 5% = 28.22 (28.215) -> 592.52 -> round 593
  bill := pos_bill(b, jsonb_build_object('table_id', current_setting('t.t2'), 'discount', 10, 'discount_type', 'percent',
            'payments', jsonb_build_array(jsonb_build_object('mode','cash','amount',300), jsonb_build_object('mode','upi','amount',293))));
  assert (bill->>'subtotal')::numeric = 627 and (bill->>'discount')::numeric = 62.70, bill::text;
  assert (bill->>'total')::numeric = 593 and bill->>'status' = 'paid' and (bill->>'due')::numeric = 0, bill::text;
  assert bill->>'table_label' = 'T2' and bill->>'customer_name' = 'Riya', 'QR order customer carried to the bill: ' || bill::text;
  assert jsonb_array_length(bill->'items') = 2, bill::text;
  assert not exists (select 1 from orders where business_id = b and table_id = current_setting('t.t2')::uuid and bill_id is null and status <> 'cancelled'), 'table freed';
  begin perform pos_bill(b, jsonb_build_object('table_id', current_setting('t.t2'))); assert false, 'double bill'; exception when raise_exception then null; end;
  -- takeaway, two KOTs on one ref, kept unpaid, then collected
  declare k jsonb; k2 jsonb; tb jsonb; begin
    k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.cc'), 'qty', 2))));
    k2 := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'ref', k->>'ref', 'items', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.fr')))));
    assert k2->>'label' = k->>'label', 'same takeaway label';
    tb := pos_bill(b, jsonb_build_object('ref', k->>'ref', 'unpaid', true));
    -- 258 + 99 = 357 + 5% = 374.85 -> 375
    assert (tb->>'total')::numeric = 375 and tb->>'status' = 'unpaid' and (tb->>'due')::numeric = 375, tb::text;
    begin perform pos_bill_pay((tb->>'id')::uuid, 'cash', 400); assert false, 'overpay'; exception when raise_exception then null; end;
    tb := pos_bill_pay((tb->>'id')::uuid, 'upi', 375); assert tb->>'status' = 'paid', tb::text;
    begin perform pos_kot(b, jsonb_build_object('kind', 'takeaway', 'ref', k->>'ref', 'items', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.fr'))))); assert false, 'KOT on billed takeaway'; exception when raise_exception then null; end;
    perform pos_bill_void((tb->>'id')::uuid, 'test');
    assert (select status from pos_bills where id = (tb->>'id')::uuid) = 'void', 'void';
  end;
  assert (select array_agg(bill_no order by bill_no) from pos_bills where business_id = b) = '{1,2}', 'bill numbers';
  begin update pos_bills set total = 1; exception when insufficient_privilege then null; end;
  assert (select total from pos_bills where business_id = b and bill_no = 1) = 593, 'bills cannot be edited directly';
end $$;
reset role;
-- GST inclusive + service charge
update menu_settings set gst_inclusive = true, service_charge = 10 where business_id = current_setting('t.biz')::uuid;
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000009d1', false);
do $$ declare b uuid := current_setting('t.biz')::uuid; bill jsonb; begin
  perform pos_kot(b, jsonb_build_object('table_id', current_setting('t.t1'), 'items', jsonb_build_array(jsonb_build_object('item_id', current_setting('t.cc')))));
  bill := pos_bill(b, jsonb_build_object('table_id', current_setting('t.t1'), 'payments', jsonb_build_array(jsonb_build_object('mode','card','amount',142))));
  -- 129 + 10% service 12.90 = 141.90 incl. GST (tax 6.76) -> 142
  assert (bill->>'service')::numeric = 12.90 and (bill->>'tax')::numeric = 6.76 and (bill->>'total')::numeric = 142 and bill->>'status' = 'paid', bill::text;
end $$;
reset role;
update menu_settings set gst_inclusive = false, service_charge = 0 where business_id = current_setting('t.biz')::uuid;
select 'restaurant POS tests passed';
