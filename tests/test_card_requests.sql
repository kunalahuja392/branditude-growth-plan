-- Card requests by QR: off by default, approve / turn down, allow everyone, existing number, repeats, replaced QR, other shops.
-- Uses Level Up Gaming (owner ...9d1):  psql -d bgp -f tests/test_card_requests.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update businesses set addon_modules = array(select distinct unnest(coalesce(addon_modules,'{}') || '{loyalty}')), status = 'active', subscription_ends = current_date + 30, reseller_id = null where id = b;
  delete from customers where business_id = b and phone in ('919811100001','919811100002','919811100003','919811100004');
  delete from card_requests where business_id = b;
  update loyalty_programs set enabled = true, card_optin = true, card_days = 0, req_enabled = false, req_auto = false, req_code = null where business_id = b; end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare x jsonb; begin x := save_card_request(current_setting('t.b')::uuid, '{}');
  assert not (x->>'enabled')::boolean and not (x->>'auto')::boolean and length(x->>'code') >= 16, 'off by default'; perform set_config('t.code', x->>'code', false); end $$;
reset role; set role anon; select pg_temp.as_user(null);
do $$ begin assert card_request_info(current_setting('t.code'))->>'status' = 'off', 'info off';
  assert card_request(current_setting('t.code'), 'Asha', '9811100001')->>'status' = 'off', 'request off'; end $$;
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ begin perform save_card_request(current_setting('t.b')::uuid, '{"enabled":true}'); end $$;
reset role; set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; i jsonb; begin
  i := card_request_info(current_setting('t.code')); assert i->>'status' = 'open' and i->>'business' is not null and not (i ? 'price'), 'info open: ' || i::text;
  assert card_request(current_setting('t.code'), 'A', '9811100001')->>'status' = 'bad', 'name needed';
  assert card_request(current_setting('t.code'), 'Asha', '12345')->>'status' = 'bad', 'phone needed';
  x := card_request(current_setting('t.code'), 'Asha Rao', '98111 00001', '1995-05-04', 'asha@example.test'); assert x->>'status' = 'pending' and length(x->>'req') >= 20, 'pending: ' || x::text;
  perform set_config('t.req1', x->>'req', false);
  x := card_request(current_setting('t.code'), 'Asha Rao', '9811100001'); assert x->>'status' = 'pending' and x->>'req' = current_setting('t.req1'), 'repeat = same request';
  assert card_request_status(current_setting('t.req1'))->>'status' = 'pending', 'status pending';
  assert card_request_status('nope')->>'status' = 'unknown', 'bad token';
  x := card_request(current_setting('t.code'), 'Ravi', '9811100002'); assert x->>'status' = 'pending', 'second'; perform set_config('t.req2', x->>'req', false);
  begin insert into card_requests (business_id, name, phone) values (current_setting('t.b')::uuid, 'x', '919811100009'); assert false, 'anon insert';
  exception when insufficient_privilege then null; end;
end $$;
-- Other shop's owner sees nothing and can't decide
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-000000000222');
do $$ declare id1 uuid; begin assert (select count(*) from card_requests) = 0 or not exists (select 1 from card_requests where business_id = current_setting('t.b')::uuid), 'RLS';
  begin perform card_request_decide(current_setting('t.b')::uuid, gen_random_uuid(), true); assert false, 'other owner'; exception when others then null; end; end $$;
-- Owner approves Asha, turns down Ravi
select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; a uuid; rv uuid; x jsonb; begin
  select id into a from card_requests where business_id = b and phone = '919811100001'; select id into rv from card_requests where business_id = b and phone = '919811100002';
  x := card_request_decide(b, a, true); assert x->>'token' is not null and x->>'name' = 'Asha Rao', 'approved: ' || x::text;
  assert (select card_started from customers where id = (x->>'id')::uuid) is not null, 'card started';
  assert (select email from customers where id = (x->>'id')::uuid) = 'asha@example.test', 'email kept';
  begin perform card_request_decide(b, a, true); assert false, 'twice'; exception when others then assert sqlerrm = 'Already done', sqlerrm; end;
  perform card_request_decide(b, rv, false);
  assert not exists (select 1 from customers where business_id = b and phone = '919811100002'), 'turned down: no card';
end $$;
reset role; set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; begin
  x := card_request_status(current_setting('t.req1')); assert x->>'status' = 'approved' and x->>'token' is not null, 'customer sees card after approval';
  assert card_request_status(current_setting('t.req2'))->>'status' = 'rejected' and card_request_status(current_setting('t.req2'))->>'token' is null, 'rejected';
  assert card_request(current_setting('t.code'), 'Ravi', '9811100002')->>'status' = 'wait', 'turned down waits 24h';
  x := card_request(current_setting('t.code'), 'Someone else', '9811100001'); assert x->>'status' = 'exists' and not (x ? 'token'), 'existing number: no card shown';
end $$;
-- Allow everyone
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ begin perform save_card_request(current_setting('t.b')::uuid, '{"auto":true}'); end $$;
reset role; set role anon; select pg_temp.as_user(null);
do $$ declare x jsonb; begin x := card_request(current_setting('t.code'), 'Meera', '9811100003'); assert x->>'status' = 'approved' and x->>'token' is not null, 'auto: ' || x::text; end $$;
-- Replace QR: old one stops
reset role; set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare x jsonb; begin x := save_card_request(current_setting('t.b')::uuid, '{"new_code":true}'); assert x->>'code' <> current_setting('t.code'), 'new code'; perform set_config('t.new', x->>'code', false); end $$;
reset role; set role anon; select pg_temp.as_user(null);
do $$ begin assert card_request(current_setting('t.code'), 'Kiran', '9811100004')->>'status' = 'off', 'old QR off';
  assert card_request(current_setting('t.new'), 'Kiran', '9811100004')->>'status' = 'approved', 'new QR works'; end $$;
reset role;
do $$ begin update loyalty_programs set req_enabled = false, req_auto = false where business_id = current_setting('t.b')::uuid; end $$;
\echo card request tests passed
