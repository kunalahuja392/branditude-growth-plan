-- Loyalty points (earn on visits incl. gaming-style direct inserts, redeem with limits, manual adjust) + visit rhythm data.
-- Uses the Level Up Gaming test business (owner ...9d1). Run after test_gaming.sql:  psql -d bgp -f tests/test_points_rhythm.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update businesses set addon_modules = array(select distinct unnest(coalesce(addon_modules,'{}') || '{loyalty}')), status = 'active', subscription_ends = current_date + 30 where id = b;
  delete from customers where business_id = b and phone in ('919811100001','919811100002');
  delete from loyalty_programs where business_id = b; end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; r jsonb; p jsonb; c uuid; bal int; begin
  assert has_module(b, 'loyalty'), 'loyalty module on';
  -- Points off: no points, asking to use points fails
  r := log_visit(b, '9811100001', 'Points Pat', 1000, null);
  c := (r->>'customer_id')::uuid;
  assert (select points from customers where id = c) = 0, 'no points while off';
  begin perform log_visit(b, '9811100001', '', 500, null, 10); assert false, 'should fail'; exception when others then assert sqlerrm like '%switched off%', sqlerrm; end;
  -- Turn points on without stamps: program row is created with stamps OFF
  perform save_points(b, '{"points_enabled":true,"points_per_100":10,"point_value":1,"points_min_redeem":50,"points_max_pct":50}');
  assert (select not enabled and points_enabled from loyalty_programs where business_id = b), 'stamps stay off';
  r := log_visit(b, '9811100001', '', 1000, null);          -- earns 100
  assert (r->>'points_earned')::int = 100, 'earned 100: ' || r::text;
  assert (select points from customers where id = c) = 100, 'balance 100';
  -- Preview limits: bill 120 -> max 50% = 60 points
  p := preview_visit(b, '9811100001', 120, null, 0);
  assert (p->>'points_max_use')::int = 60 and (p->>'points')::int = 100, 'max use 60: ' || p::text;
  p := preview_visit(b, '9811100001', 120, null, 70);
  assert p->>'points_error' like 'At most 60%', 'over limit: ' || coalesce(p->>'points_error','null');
  -- Redeem 60 on a 120 bill: pays 60, earns 6 on the 60 paid
  r := log_visit(b, '9811100001', '', 120, null, 60);
  assert (r->>'net')::numeric = 60, 'net 60: ' || (r->>'net');
  assert (r->>'points_after')::int = 100 - 60 + 6, 'balance 46: ' || (r->>'points_after');
  assert exists (select 1 from visits where customer_id = c and points_used = 60 and points_value = 60 and discount = 60 and net = 60 and points_earned = 6), 'visit row records points';
  -- Below minimum (46 < 50): can't redeem, max use 0
  p := preview_visit(b, '9811100001', 1000, null, 0);
  assert (p->>'points_max_use')::int = 0, 'below minimum';
  begin perform log_visit(b, '9811100001', '', 1000, null, 40); assert false, 'should fail'; exception when others then assert sqlerrm like 'Points can be used from 50%', sqlerrm; end;
  -- New customer can't redeem
  begin perform log_visit(b, '9811100002', 'Newbie', 100, null, 10); assert false, 'should fail'; exception when others then assert sqlerrm like 'New customers%', sqlerrm; end;
  -- Manual adjust: add 20, take away 30, can't go negative
  bal := adjust_points(b, c, 20, 'Goodwill');
  assert bal = 66, 'after +20: ' || bal;
  bal := adjust_points(b, c, -30, 'Used on gaming bill');
  assert bal = 36, 'after -30: ' || bal;
  begin perform adjust_points(b, c, -100, ''); assert false, 'should fail'; exception when others then assert sqlerrm like '%that many points%', sqlerrm; end;
end $$;
-- Direct visit insert (how gaming bills save visits, inside their own functions) also earns
reset role;
do $$ declare b uuid := current_setting('t.b')::uuid; c uuid; begin
  select id into c from customers where business_id = b and phone = '919811100001';
  insert into visits (business_id, customer_id, gross, discount, net) values (b, c, 300, 0, 300);
  assert (select points from customers where id = c) = 66, 'gaming-style visit earned 30';
  assert (select sum(delta) from points_ledger where customer_id = c) = (select points from customers where id = c), 'ledger = balance';
  assert (select count(*) from points_ledger where customer_id = c and kind = 'redeem') = 2, 'two redemptions';
end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
-- Ledger is read-only for app users
do $$ begin
  begin insert into points_ledger (business_id, customer_id, delta, kind) select current_setting('t.b')::uuid, id, 999, 'adjust' from customers limit 1; assert false, 'insert should fail';
  exception when insufficient_privilege then null; end;
end $$;
-- Rhythm: customers with 3+ visit days are returned with their days, newest first
reset role;
do $$ declare b uuid := current_setting('t.b')::uuid; c uuid; begin
  select id into c from customers where business_id = b and phone = '919811100001';
  update visits set created_at = now() - make_interval(days => (7 * n.i)::int) from (select id, row_number() over (order by created_at) - 1 as i from visits where customer_id = c) n where visits.id = n.id;
end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; v jsonb; e jsonb; begin
  v := customer_rhythm(b);
  select x into e from jsonb_array_elements(v) x where x->>'c' = (select id::text from customers where business_id = b and phone = '919811100001');
  assert e is not null, 'regular is in rhythm list: ' || v::text;
  assert jsonb_array_length(e->'d') >= 4, 'has visit days: ' || (e->'d')::text;
  assert (e->'d'->>0)::date > (e->'d'->>1)::date, 'newest first';
  assert not exists (select 1 from jsonb_array_elements(v) x where x->>'c' = (select id::text from customers where business_id = b and phone = '919811100002')), 'one-timers left out';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin perform customer_rhythm(current_setting('t.b')::uuid); assert false, 'stranger should be blocked'; exception when others then assert sqlerrm = 'Not allowed', sqlerrm; end $$;
reset role;
\echo POINTS + RHYTHM TESTS PASSED
