-- Self check-in by shop QR: off by default, token on the phone, cooldown, reward visits go to the counter, shop OK mode, new code, other shops.
-- Uses the Level Up Gaming test business (owner ...9d1):  psql -d bgp -f tests/test_self_checkin.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update businesses set addon_modules = array(select distinct unnest(coalesce(addon_modules,'{}') || '{loyalty}')), status = 'active', subscription_ends = current_date + 30 where id = b;
  delete from customers where business_id = b and phone in ('919822200011');
  update loyalty_programs set enabled = true, stamps = 6, scratch_enabled = false, selfin_enabled = false, selfin_approve = false, selfin_hours = 12, selfin_code = null where business_id = b;
  delete from loyalty_rewards where business_id = b; insert into loyalty_rewards (business_id, visit_no, type, value) values (b, 4, 'percent', 10), (b, 6, 'percent', 20); end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; r jsonb; c uuid; tok text; code text; old text; x jsonb; sid uuid; begin
  r := log_visit(b, '9822200011', 'Self Sana', 300, null); c := (r->>'customer_id')::uuid;   -- staff visit 1
  select card_token into tok from customers where id = c;
  -- Off by default
  x := save_selfin(b, '{}'); code := x->>'code'; assert not (x->>'enabled')::boolean and length(code) >= 16, 'off, code made';
  perform set_config('t.code', code, false); perform set_config('t.tok', tok, false); perform set_config('t.c', c::text, false);
end $$;
-- Customer side runs as anon
reset role; set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; begin
  x := self_checkin(current_setting('t.code'), array[current_setting('t.tok')]); assert x->>'status' = 'off', 'off: ' || x::text;
end $$;
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; begin perform save_selfin(b, '{"enabled":true,"hours":12}'); end $$;
reset role; set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; c uuid := current_setting('t.c')::uuid; begin
  -- Staff visit just now: must wait
  x := self_checkin(current_setting('t.code'), array[current_setting('t.tok')]); assert x->>'status' = 'wait', 'cooldown: ' || x::text;
  -- Wrong code / no card on phone
  x := self_checkin('nope-nope-nope', array[current_setting('t.tok')]); assert x->>'status' = 'off', 'wrong code';
  x := self_checkin(current_setting('t.code'), array['x'||repeat('a',20)]); assert x->>'status' = 'no_card', 'no card';
  begin insert into visits (business_id, customer_id, gross, discount, net) values (current_setting('t.b')::uuid, c, 0,0,0); assert false, 'anon insert';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
update visits set created_at = now() - interval '13 hours' where customer_id = current_setting('t.c')::uuid;
set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; begin
  x := self_checkin(current_setting('t.code'), array['zz'||repeat('b',20), current_setting('t.tok')]);
  assert x->>'status' = 'added' and (x->>'stamps')::int = 2, 'added visit 2: ' || x::text;
  x := self_checkin(current_setting('t.code'), array[current_setting('t.tok')]); assert x->>'status' = 'wait', 'second scan waits';
end $$;
reset role;
do $$ begin
  assert (select count(*) from visits where customer_id = current_setting('t.c')::uuid and source = 'self' and gross = 0 and points_earned = 0) = 1, 'one self visit, no points';
  assert (select stamps from customers where id = current_setting('t.c')::uuid) = 2, 'stamps 2';
  assert (select count(*) from scratch_cards where customer_id = current_setting('t.c')::uuid) = 0, 'no scratch';
end $$;
update visits set created_at = now() - interval '13 hours' where customer_id = current_setting('t.c')::uuid;
set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; begin
  x := self_checkin(current_setting('t.code'), array[current_setting('t.tok')]); assert x->>'status' = 'added' and (x->>'stamps')::int = 3, 'visit 3';
end $$;
reset role; update visits set created_at = now() - interval '13 hours' where customer_id = current_setting('t.c')::uuid;
set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; begin
  x := self_checkin(current_setting('t.code'), array[current_setting('t.tok')]); assert x->>'status' = 'counter', 'visit 4 has a reward: ' || x::text;
end $$;
reset role; do $$ begin assert (select stamps from customers where id = current_setting('t.c')::uuid) = 3, 'not added'; end $$;
-- Shop OK mode + new code
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; x jsonb; c uuid := current_setting('t.c')::uuid; begin

  perform log_visit(b, '9822200011', '', 400, null);   -- staff gives visit 4 (reward)
  x := save_selfin(b, '{"approve":true}'); perform set_config('t.code', x->>'code', false);
end $$;
reset role; update visits set created_at = now() - interval '13 hours' where customer_id = current_setting('t.c')::uuid;
reset role; set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; begin
  x := self_checkin(current_setting('t.code'), array[current_setting('t.tok')]); assert x->>'status' = 'pending', 'pending: ' || x::text;
  x := self_checkin(current_setting('t.code'), array[current_setting('t.tok')]); assert x->>'status' = 'pending', 'still pending, no duplicate';
end $$;
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; x jsonb; sid uuid; old text := current_setting('t.code'); begin
  select id into sid from self_checkins where business_id = b and status = 'pending';
  x := selfin_decide(b, sid, true); assert (x->>'stamps')::int = 5, 'OK added visit 5: ' || x::text;
  begin perform selfin_decide(b, sid, true); assert false, 'twice'; exception when others then assert sqlerrm = 'Already done', sqlerrm; end;
  x := save_selfin(b, '{"new_code":true}'); assert x->>'code' <> old, 'new code'; perform set_config('t.new', x->>'code', false);
end $$;
-- Other businesses can't see or decide
select pg_temp.as_user('00000000-0000-0000-0000-000000000222');
do $$ begin assert (select count(*) from self_checkins where business_id = current_setting('t.b')::uuid) = 0, 'RLS';
  begin perform save_selfin(current_setting('t.b')::uuid, '{"enabled":false}'); assert false, 'other owner'; exception when others then null; end; end $$;
reset role; set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; begin
  x := self_checkin(current_setting('t.code'), array[current_setting('t.tok')]); assert x->>'status' = 'off', 'old QR stops working';
end $$;
reset role;
-- Cards on request: a card not started yet is sent to the counter
update loyalty_programs set card_optin = true, selfin_approve = false where business_id = current_setting('t.b')::uuid;
update customers set card_started = null where id = current_setting('t.c')::uuid;
update visits set created_at = now() - interval '13 hours' where customer_id = current_setting('t.c')::uuid;
set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; begin x := self_checkin(current_setting('t.new'), array[current_setting('t.tok')]); assert x->>'status' = 'start', 'not started: ' || x::text; end $$;
reset role; update loyalty_programs set card_optin = false where business_id = current_setting('t.b')::uuid;
\echo self check-in tests passed
