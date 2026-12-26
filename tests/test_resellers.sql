-- Resellers: reseller-shop logins get no price (tables refuse them, functions leave prices out), direct shops and visitors unchanged.
-- Uses Level Up Gaming (owner ...9d1) as the reseller shop:  psql -d bgp -f tests/test_resellers.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; o uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  select m.user_id into o from business_members m join businesses x on x.id = m.business_id where x.id <> b and x.reseller_id is null and m.role = 'owner'
    and m.user_id not in (select user_id from business_members where business_id = b) limit 1;
  perform set_config('t.direct', o::text, false);
  update businesses set reseller_id = null where id = b; delete from resellers where name = 'Test Reseller Co'; end $$;
-- Visitor and direct owner see prices before and after
set role anon; select pg_temp.as_user(null);
do $$ begin assert (select count(*) from packages) > 0, 'anon sees packages'; end $$;
reset role;
-- Team adds a reseller and puts the shop under it (needs a staff login)
do $$ declare s uuid; begin select id into s from profiles where role in ('super_admin','team') limit 1; perform set_config('t.staff', s::text, false); end $$;
set role authenticated; select pg_temp.as_user(current_setting('t.staff'));
do $$ declare r uuid; begin
  begin perform admin_save_reseller('{"name":"X","phone":"9"}'); assert false, 'bad input'; exception when others then null; end;
  r := admin_save_reseller('{"name":"Test Reseller Co","phone":"98765 43210","note":"test"}');
  assert (select phone from resellers where id = r) = '919876543210', 'phone normalised';
  perform admin_set_business_reseller(current_setting('t.b')::uuid, r); perform set_config('t.r', r::text, false);
  assert (select count(*) from packages) > 0, 'staff still sees packages';
end $$;
-- Reseller shop owner: no price anywhere
select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; x jsonb; begin
  assert is_reseller_user(), 'is reseller user';
  assert (select count(*) from packages) = 0, 'no packages';
  assert (select count(*) from wa_credit_packs) = 0, 'no credit packs';
  assert (select count(*) from products) = 0, 'no products';
  assert (select count(*) from modules) = 0, 'no modules table';
  x := my_plan(b); assert x is null or not (x ? 'monthly_price' or x ? 'yearly_price' or x ? 'setup_fee' or x ? 'discount_percent'), 'plan without price: ' || coalesce(x::text,'null');
  x := my_modules(); assert jsonb_array_length(x) > 0 and not exists (select 1 from jsonb_array_elements(x) e where e ? 'addon_price'), 'modules without price';
  assert wa_custom_rates() is null, 'no rates';
  x := reseller_contact(b); assert x->>'name' = 'Test Reseller Co' and x->>'phone' = '919876543210', 'contact: ' || x::text;
  assert (select packages from (select (select p from packages p where p.id = bb.package_id) as packages from businesses bb where bb.id = b) z) is null, 'join gives no plan row';
  begin perform admin_save_reseller('{"name":"Hack","phone":"9876543210"}'); assert false, 'owner cannot add resellers'; exception when others then null; end;
  assert (select count(*) from resellers) = 0, 'owner cannot read resellers table';
end $$;
-- Direct shop owner: unchanged
select pg_temp.as_user(current_setting('t.direct'));
do $$ begin assert not is_reseller_user(), 'direct'; assert (select count(*) from packages) > 0, 'direct sees packages';
  assert wa_custom_rates() is not null, 'direct gets rates'; assert reseller_contact(current_setting('t.b')::uuid) is null, 'no contact for other shop'; end $$;
reset role;
-- No renewal reminders to reseller shops
do $$ declare b uuid := current_setting('t.b')::uuid; begin
  update businesses set status = 'active', subscription_ends = current_date + 3, phone = '919999900001' where id = b;
  delete from plan_reminder_log where business_id = b;
  assert not exists (select 1 from jsonb_array_elements(plan_reminders_due()) e where e->>'business_id' = b::text), 'no reminder for reseller shop';
  update businesses set reseller_id = null where id = b;
  assert exists (select 1 from jsonb_array_elements(plan_reminders_due()) e where e->>'business_id' = b::text), 'reminder again once direct';
  update businesses set subscription_ends = current_date + 30 where id = b;
  delete from resellers where name = 'Test Reseller Co'; end $$;
\echo reseller tests passed
