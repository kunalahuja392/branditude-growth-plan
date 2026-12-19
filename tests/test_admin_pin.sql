-- Admin PIN for KOT reprint: only owner/admin sets it, hash only, wrong PIN refused, 5 wrong tries lock it, reprints logged.
--   psql -d bgp -f tests/test_admin_pin.sql   (rolls back)
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000c0001', 'pin.owner@x.test'), ('00000000-0000-0000-0000-0000000c0002', 'pin.staff@x.test') on conflict do nothing;
insert into businesses (id, name, slug, owner_id) values ('00000000-0000-0000-0000-0000000cb001', 'PIN Café', 'pin-cafe-test', '00000000-0000-0000-0000-0000000c0001');
update businesses set status = 'active', subscription_ends = current_date + 30, addon_modules = '{menu}' where id = '00000000-0000-0000-0000-0000000cb001';
insert into business_members (business_id, user_id, role) values ('00000000-0000-0000-0000-0000000cb001', '00000000-0000-0000-0000-0000000c0001', 'owner'), ('00000000-0000-0000-0000-0000000cb001', '00000000-0000-0000-0000-0000000c0002', 'staff') on conflict do nothing;
update business_members set perms = '{menu}' where user_id = '00000000-0000-0000-0000-0000000c0002';
set role authenticated;
do $$ declare b uuid := '00000000-0000-0000-0000-0000000cb001'; ok boolean; begin
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000c0002');
  begin perform pos_reprint_ok(b, '1234'); raise exception 'staff reprinted without a PIN being set'; exception when others then if sqlerrm not like 'No admin PIN%' then raise; end if; end;
  begin perform pos_pin_set(b, '1234'); raise exception 'staff set the PIN'; exception when others then if sqlerrm not like 'Only the owner%' then raise; end if; end;
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000c0001');
  assert pos_reprint_ok(b, null, 'kot', 'KOT 1'), 'owner should reprint before a PIN exists';
  begin perform pos_pin_set(b, '12a'); raise exception 'bad PIN accepted'; exception when others then if sqlerrm not like 'The PIN must%' then raise; end if; end;
  perform pos_pin_set(b, '4826');
  assert (pos_pin_status(b)->>'set')::boolean, 'status set';
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000c0002');
  assert not (pos_pin_status(b)->>'admin')::boolean, 'staff is not admin';
  assert not pos_reprint_ok(b, '0000', 'kot', 'KOT 2'), 'wrong PIN refused';
  assert pos_reprint_ok(b, '4826', 'kot', 'KOT 2'), 'right PIN works';
  for i in 1..5 loop ok := pos_reprint_ok(b, '9999'); end loop;
  begin perform pos_reprint_ok(b, '4826'); raise exception 'not locked'; exception when others then if sqlerrm not like 'Too many%' then raise; end if; end;
  assert (select count(*) from pos_reprints where business_id = b) = 2, 'two reprints logged';
end $$;
reset role;
select 'admin pin tests PASSED';
rollback;
