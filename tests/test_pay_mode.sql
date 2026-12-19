-- Change a bill's payment mode: PIN, total must match, logged.   psql -d bgp -f tests/test_pay_mode.sql (rolls back)
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000c0001', 'pin.owner@x.test'), ('00000000-0000-0000-0000-0000000c0002', 'pin.staff@x.test') on conflict do nothing;
insert into businesses (id, name, slug, owner_id) values ('00000000-0000-0000-0000-0000000cb001', 'PIN Café', 'pin-cafe-test', '00000000-0000-0000-0000-0000000c0001');
update businesses set status = 'active', subscription_ends = current_date + 30, addon_modules = '{menu}' where id = '00000000-0000-0000-0000-0000000cb001';
insert into business_members (business_id, user_id, role, perms) values ('00000000-0000-0000-0000-0000000cb001', '00000000-0000-0000-0000-0000000c0001', 'owner', '{}'), ('00000000-0000-0000-0000-0000000cb001', '00000000-0000-0000-0000-0000000c0002', 'staff', '{menu}') on conflict do nothing;
insert into pos_bills (id, business_id, bill_no, table_label, total, paid, due, status, payments) values ('00000000-0000-0000-0000-0000000cbb01', '00000000-0000-0000-0000-0000000cb001', 7, 'T1', 368, 368, 0, 'paid', '[{"mode":"cash","amount":368,"at":"2026-12-19T10:00:00Z"}]');
set role authenticated;
do $$ declare b uuid := '00000000-0000-0000-0000-0000000cbb01'; r jsonb; begin
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000c0001'); perform pos_pin_set('00000000-0000-0000-0000-0000000cb001', '4826');
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000c0002');
  r := pos_bill_paymode(b, '{"upi":368}', '1111', 'customer paid by UPI'); assert r->>'error' = 'Wrong PIN', 'wrong pin';
  begin perform pos_bill_paymode(b, '{"upi":300}', '4826', 'customer paid by UPI'); raise exception 'bad total accepted'; exception when others then if sqlerrm not like 'Cash + UPI%' then raise; end if; end;
  r := pos_bill_paymode(b, '{"upi":268,"cash":100}', '4826', 'part UPI');
  assert (select payments from pos_bills where id = b) @> '[{"mode":"upi","amount":268},{"mode":"cash","amount":100}]', 'payments changed';
  assert (select count(*) from pos_pay_changes where bill_id = b) = 1, 'logged';
end $$;
reset role;
do $$ begin assert (select fails from pos_pins where business_id = '00000000-0000-0000-0000-0000000cb001') = 0, 'fails reset'; end $$;
select 'pay mode tests PASSED';
rollback;
