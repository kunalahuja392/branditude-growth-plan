-- POS upgrade: options priced on the server, cancel with reason, split bill, bill printed, NC bills, customer visit + points, void undo, day report.
-- Run after test_pos.sql:  psql -d bgp -f tests/test_pos_upgrade.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin
  select id into b from businesses where name = 'Level Up Gaming'; perform set_config('t.b', b::text, false);
  update businesses set addon_modules = array(select distinct unnest(coalesce(addon_modules,'{}') || '{menu,loyalty}')), status = 'active', subscription_ends = current_date + 30 where id = b;
  delete from pos_bills where business_id = b; delete from orders where business_id = b; delete from pos_voids where business_id = b;
  delete from customers where business_id = b and phone = '919811177777';
  insert into loyalty_programs (business_id, enabled) values (b, false) on conflict (business_id) do nothing;
  update loyalty_programs set points_enabled = true, points_per_100 = 10, point_value = 1, points_min_redeem = 20, points_max_pct = 50 where business_id = b;
  update menu_settings set gst_rate = 5, gst_inclusive = false, service_charge = 0 where business_id = b;
  -- pizza with sizes (required) and add-ons (up to 2)
  update menu_items set short_code = 'PT', options = '[{"n":"Size","min":1,"max":1,"c":[{"n":"Regular","p":0},{"n":"Large","p":100}]},{"n":"Add-ons","min":0,"max":2,"c":[{"n":"Extra cheese","p":40},{"n":"Jalapeno","p":30}]}]'
   where business_id = b and name = 'Paneer Tikka';
end $$;

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; t1 uuid; t2 uuid; pt uuid; cc uuid; k jsonb; r jsonb; s jsonb; i uuid; rep jsonb; begin
  select id into t1 from dining_tables where business_id = b and label = 'T1'; select id into t2 from dining_tables where business_id = b and label = 'T2';
  select id into pt from menu_items where business_id = b and name = 'Paneer Tikka'; select id into cc from menu_items where business_id = b and name = 'Cold Coffee';
  -- options: size is required, price comes from the menu (249 + 100 + 40)
  begin perform pos_kot(b, jsonb_build_object('table_id', t1, 'items', jsonb_build_array(jsonb_build_object('item_id', pt)))); assert false, 'size required';
  exception when others then assert sqlerrm like 'Choose size%', sqlerrm; end;
  begin perform pos_kot(b, jsonb_build_object('table_id', t1, 'items', jsonb_build_array(jsonb_build_object('item_id', pt, 'o', '[[0,1],[1,0],[1,1],[1,0]]'::jsonb)))); assert false, 'too many';
  exception when others then null; end;
  k := pos_kot(b, jsonb_build_object('table_id', t1, 'items', jsonb_build_array(jsonb_build_object('item_id', pt, 'qty', 2, 'o', '[[0,1],[1,0]]'::jsonb), jsonb_build_object('item_id', cc, 'qty', 3))));
  assert (k->>'total')::numeric = 2 * 389 + 3 * 129, 'priced with options ' || (k->>'total');
  assert exists (select 1 from order_items where order_id = (k->>'order_id')::uuid and name = 'Paneer Tikka (Large, Extra cheese)' and price = 389 and jsonb_array_length(options) = 2), 'line label & options kept';
  -- cancel 1 cold coffee: reason required, logged
  select id into i from order_items where order_id = (k->>'order_id')::uuid and name = 'Cold Coffee';
  begin perform pos_remove_item(i, 1, ''); assert false, 'reason required'; exception when others then assert sqlerrm like 'Say why%', sqlerrm; end;
  perform pos_remove_item(i, 1, 'Customer changed mind');
  assert (select qty from order_items where id = i) = 2, 'one removed';
  assert exists (select 1 from pos_voids where business_id = b and item_name = 'Cold Coffee' and qty = 1 and amount = 129 and reason = 'Customer changed mind' and table_label = 'T1'), 'void logged';
  -- bill printed state
  perform pos_mark_printed(b, t1, null);
  assert (select bool_and(printed_at is not null) from orders where business_id = b and table_id = t1 and bill_id is null), 'printed';
  -- split: 1 cold coffee onto its own bill
  s := pos_split(b, t1, jsonb_build_array(jsonb_build_object('id', i, 'qty', 1)));
  assert s->>'label' = 'T1 · split 1' and (s->>'items')::int = 1, 'split ' || s::text;
  assert (select qty from order_items where id = i) = 1, 'qty left on table';
  r := pos_bill(b, jsonb_build_object('ref', s->>'ref', 'payments', jsonb_build_array(jsonb_build_object('mode', 'upi', 'amount', 135))));
  assert (r->>'total')::numeric = 135 and r->>'status' = 'paid', 'split bill ' || r::text;   -- 129 + 5% = 135.45 → 135
  -- table bill with a customer phone: visit + points earned
  r := pos_bill(b, jsonb_build_object('table_id', t1, 'customer_phone', '98111 77777', 'customer_name', 'Meera', 'unpaid', true));
  assert (r->>'total')::numeric = round((2 * 389 + 129) * 1.05), 'table total ' || (r->>'total');
  assert (r->'items'->0->>'cat') is not null, 'category on bill lines';
  assert (r->>'points_earned')::int = floor(round((2 * 389 + 129) * 1.05) * 10 / 100), 'points earned ' || (r->>'points_earned');
  assert (select visits = 1 and name = 'Meera' from customers where business_id = b and phone = '919811177777'), 'customer added with visit';
  -- next visit uses points (max 50% of bill); too many is refused
  k := pos_kot(b, jsonb_build_object('table_id', t2, 'items', jsonb_build_array(jsonb_build_object('item_id', cc, 'qty', 1))));
  begin perform pos_bill(b, jsonb_build_object('table_id', t2, 'customer_phone', '9811177777', 'points_use', 80)); assert false, 'max points';
  exception when others then assert sqlerrm like 'At most 64 points%', sqlerrm; end;
  r := pos_bill(b, jsonb_build_object('table_id', t2, 'customer_phone', '9811177777', 'points_use', 50, 'unpaid', true));
  assert (r->>'points_used')::int = 50 and (r->>'discount')::numeric = 50 and (r->>'total')::numeric = round((129 - 50) * 1.05), 'points as discount ' || r::text;
  assert (select points from customers where business_id = b and phone = '919811177777') = (r->>'points_after')::int, 'balance returned';
  perform set_config('t.bill', r->>'id', false);
  -- NC bill needs a reason, total 0
  k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', cc, 'qty', 2))));
  begin perform pos_bill(b, jsonb_build_object('ref', k->>'ref', 'nc', true)); assert false, 'nc reason'; exception when others then assert sqlerrm like 'Say why%', sqlerrm; end;
  r := pos_bill(b, jsonb_build_object('ref', k->>'ref', 'nc', true, 'nc_reason', 'Staff meal'));
  assert (r->>'total')::numeric = 0 and (r->>'nc')::boolean and r->>'status' = 'paid', 'nc bill ' || r::text;
  -- day report
  rep := pos_day_report(b, current_date, current_date);
  assert (rep->>'bills')::int = 3 and (rep->'nc'->>'count')::int = 1 and (rep->'nc'->>'amount')::numeric = 258, 'report counts ' || rep::text;
  assert (rep->'by_mode'->>'upi')::numeric = 135, 'by mode';
  assert jsonb_array_length(rep->'voids') = 1 and jsonb_array_length(rep->'items') >= 2 and jsonb_array_length(rep->'cats') >= 1, 'items, cats, voids';
  assert (rep->>'points_value')::numeric = 50, 'points value';
end $$;

-- cancelling the points bill gives the points back and removes the visit
do $$ declare b uuid := current_setting('t.b')::uuid; before int; earned int; begin
  select points into before from customers where business_id = b and phone = '919811177777';
  select v.points_earned into earned from pos_bills pb join visits v on v.id = pb.visit_id where pb.id = current_setting('t.bill')::uuid;
  perform pos_bill_void(current_setting('t.bill')::uuid, 'test');
  assert (select points from customers where business_id = b and phone = '919811177777') = before + 50 - earned, 'points restored';
  assert (select visits from customers where business_id = b and phone = '919811177777') = 1, 'visit removed';
  assert (select sum(delta) from points_ledger where customer_id = (select id from customers where business_id = b and phone = '919811177777'))
       = (select points from customers where business_id = b and phone = '919811177777'), 'ledger matches balance';
end $$;
-- outsiders can't see the report or voids
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin
  begin perform pos_day_report(current_setting('t.b')::uuid, current_date, current_date); assert false, 'stranger report'; exception when others then assert sqlerrm = 'Not allowed', sqlerrm; end;
  assert (select count(*) from pos_voids where business_id = current_setting('t.b')::uuid) = 0, 'voids hidden';
end $$;
reset role;
\echo POS UPGRADE TESTS PASSED
