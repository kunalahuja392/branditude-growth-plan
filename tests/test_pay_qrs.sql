-- Payment QRs: owner-only edits, rules (bill range, daily / monthly cap, order), collections per QR.
-- Run after test_pos_channels.sql:  psql -d bgp -f tests/test_pay_qrs.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin
  select id into b from businesses where name = 'Level Up Gaming'; perform set_config('t.b', b::text, false);
  delete from pos_bills where business_id = b; delete from orders where business_id = b; delete from pay_qrs where business_id = b;
  update menu_settings set gst_rate = 0, service_charge = 0 where business_id = b;
  update business_members set perms = '{gaming,menu}' where business_id = b and user_id = '00000000-0000-0000-0000-0000000009d2';
end $$;

-- staff with POS access but not Settings can't add a QR (they'd control where money goes)
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d2');
do $$ begin
  begin insert into pay_qrs (business_id, label, upi_uri, vpa) values (current_setting('t.b')::uuid, 'Mine', 'upi://pay?pa=thief@ybl', 'thief@ybl'); assert false, 'staff insert';
  exception when insufficient_privilege then null; when others then assert sqlerrm like '%row-level security%', sqlerrm; end;
  assert (select count(*) from pay_qrs) = 0;
end $$;

select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; small uuid; big uuid; spare uuid; q jsonb; cc uuid; k jsonb; r jsonb; begin
  insert into pay_qrs (business_id, label, upi_uri, vpa, max_bill, daily_cap, sort) values (b, 'Small bills', 'upi://pay?pa=cafe.small@okaxis&pn=Cafe', 'cafe.small@okaxis', 500, 600, 1) returning id into small;
  insert into pay_qrs (business_id, label, upi_uri, vpa, min_bill, monthly_cap, sort) values (b, 'Big bills', 'upi://pay?pa=cafe.big@okhdfc', 'cafe.big@okhdfc', 300, 100000, 2) returning id into big;
  insert into pay_qrs (business_id, label, upi_uri, vpa, sort) values (b, 'Spare', 'upi://pay?pa=cafe.spare@ybl', 'cafe.spare@ybl', 3) returning id into spare;
  begin insert into pay_qrs (business_id, label, upi_uri, vpa) values (b, 'Bad', 'https://evil.example', 'x@y'); assert false, 'bad uri';
  exception when check_violation then null; end;
  assert (pos_pick_qr(b, 200)->>'id')::uuid = small, 'small bill -> small QR';
  assert (pos_pick_qr(b, 800)->>'id')::uuid = big, 'big bill -> big QR';
  -- collect 387 by UPI on the small QR, then the next 258 would cross its 600/day cap and moves to big? (258 < 300 min) -> spare
  select id into cc from menu_items where business_id = b and price = 129 and options = '[]'::jsonb order by name limit 1;
  k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', cc, 'qty', 3))));
  r := pos_bill(b, jsonb_build_object('ref', k->>'ref', 'payments', jsonb_build_array(jsonb_build_object('mode', 'upi', 'amount', 387))));
  perform pos_bill_qr((r->>'id')::uuid, small);
  assert (pos_pick_qr(b, 200)->>'id')::uuid = small, 'still room: 387+200 <= 600';
  assert (pos_pick_qr(b, 258)->>'id')::uuid = spare, 'over the small cap and under the big minimum -> spare';
  assert (pos_pick_qr(b, 400)->>'id')::uuid = big;
  update pay_qrs set active = false where id = spare;
  assert pos_pick_qr(b, 258) is null, 'no QR allows it';
  q := pos_qr_report(b, current_date, current_date);
  assert (q->0->>'day')::numeric = 387 and (q->0->>'range')::numeric = 387 and (q->1->>'day')::numeric = 0, q::text;
  -- cash payments don't count against a QR
  k := pos_kot(b, jsonb_build_object('kind', 'takeaway', 'items', jsonb_build_array(jsonb_build_object('item_id', cc))));
  r := pos_bill(b, jsonb_build_object('ref', k->>'ref', 'payments', jsonb_build_array(jsonb_build_object('mode', 'cash', 'amount', 129))));
  perform pos_bill_qr((r->>'id')::uuid, small);
  assert (pos_qr_report(b, current_date, current_date)->0->>'day')::numeric = 387;
end $$;

-- outsiders can't see QRs or pick one
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin
  assert (select count(*) from pay_qrs) = 0, 'outsider read';
  begin perform pos_pick_qr(current_setting('t.b')::uuid, 100); assert false, 'outsider pick'; exception when others then assert sqlerrm like '%Not allowed%', sqlerrm; end;
end $$;
reset role;
update business_members set perms = '{gaming}' where user_id = '00000000-0000-0000-0000-0000000009d2';
\echo test_pay_qrs PASSED
