-- Intern portal CRM: demo given + its length → the follow-up comes up when the demo ends.
--   psql -d bgp -f tests/test_intern_demo.sql   (runs inside a transaction and rolls back)
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
create function pg_temp.wk(d date) returns date language sql as $$ select d + case when extract(dow from d) = 0 then 1 else 0 end $$;
delete from in_lead_links; delete from in_clients; delete from in_wa_queue; delete from in_sales_team; delete from in_people;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000d000','demo.admin@example.test'), ('00000000-0000-0000-0000-00000000d001','demo.a@example.test'), ('00000000-0000-0000-0000-00000000d002','demo.b@example.test') on conflict do nothing;
insert into profiles (id, role) values ('00000000-0000-0000-0000-00000000d000','super_admin') on conflict (id) do update set role = 'super_admin';
insert into in_people (id, user_id, email, name) values ('00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-00000000d001','demo.a@example.test','Asha'), ('00000000-0000-0000-0000-0000000000d2','00000000-0000-0000-0000-00000000d002','demo.b@example.test','Bala');

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000d001');
do $$ declare c jsonb; i uuid; t date := in_today(); begin
  c := in_client_save('{"name":"Cafe","phone":"9000000021"}'); i := (c->>'id')::uuid;
  begin perform in_client_save(jsonb_build_object('id', i, 'status', 'demo_given')); assert false; exception when raise_exception then null; end;   -- needs a length
  begin perform in_client_demo(i, 0); assert false; exception when raise_exception then null; end;
  begin perform in_client_demo(i, 3, t + 1); assert false; exception when raise_exception then null; end;
  c := in_client_demo(i, 7);
  assert c->>'status' = 'demo_given' and (c->>'demo_ends')::date = t + 7 and (c->>'next_follow')::date = pg_temp.wk(t + 7), 'follow-up on the day it ends ' || c::text;
  c := in_client_demo(i, 7); assert (c->>'next_follow')::date = pg_temp.wk(t + 7), 'same again keeps the date';
  c := in_client_demo(i, 10); assert (c->>'next_follow')::date = pg_temp.wk(t + 10), 'longer demo moves it';
  c := in_client_save(jsonb_build_object('id', i, 'status', 'demo_given', 'notes', 'x')); assert (c->>'next_follow')::date = pg_temp.wk(t + 10), 'editing keeps it';
  -- a check-in while it runs
  c := in_client_followup(i, 'all good?', t + 1); assert c->>'status' = 'demo_given' and (c->>'next_follow')::date = t + 1, 'own date wins';
  c := in_client_followup(i, 'again'); assert c->>'status' = 'demo_given' and (c->>'next_follow')::date = pg_temp.wk(t + 10) and not (c->>'demo_done')::boolean, 'back to the end of the demo ' || c::text;
  -- another status while it runs: normal dates, never past the end
  c := in_client_demo(i, 1); c := in_client_save(jsonb_build_object('id', i, 'status', 'quotation')); assert (c->>'next_follow')::date <= pg_temp.wk(t + 1) and not (c->>'demo_done')::boolean, 'not past the end';
  -- ended (given 3 days ago for 3 days): due today, the follow-up closes it
  c := in_client_demo(i, 3, t - 3); assert (c->>'next_follow')::date = pg_temp.wk(t), 'due now';
  c := in_client_demo(i, 1, t - 9); assert (c->>'next_follow')::date = pg_temp.wk(t), 'long over: due now';
  c := in_client_followup(i, 'liked it'); assert c->>'status' = 'followed_up' and (c->>'demo_done')::boolean and (c->>'next_follow')::date > t, 'followed up ' || c::text;
  -- marked by mistake
  c := in_client_demo(i, 5); c := in_client_save(jsonb_build_object('id', i, 'status', 'demo_booked')); assert c->>'demo_ends' is null and (c->>'next_follow')::date <= t + 2, 'undone';
  c := in_client_demo(i, 5); c := in_client_save(jsonb_build_object('id', i, 'status', 'continued')); assert c->>'next_follow' is null and (c->>'demo_done')::boolean, 'sold: no demo follow-up';
  begin perform in_client_demo(i, 5); assert false; exception when raise_exception then null; end;
end $$;
-- someone else's client, and signed out
select pg_temp.as_user('00000000-0000-0000-0000-00000000d002');
reset role; create temp table ids as select id from in_clients; update in_clients set status = 'dropped'; grant select on ids to authenticated, anon;
set role authenticated;
do $$ begin perform in_client_demo((select id from ids), 3); assert false, 'not theirs'; exception when raise_exception then assert sqlerrm = 'Not allowed', sqlerrm; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000d000');
do $$ begin assert in_client_demo((select id from ids), 3)->>'status' = 'demo_given', 'the admin can, also for a dropped client'; end $$;
reset role; set role anon; select pg_temp.as_user('');
do $$ begin perform in_client_demo((select id from ids), 3); assert false; exception when insufficient_privilege then null; end $$;
reset role;
do $$ begin assert (select count(*) from in_wa_queue where kind <> 'in_client_won') = 0, 'no message goes out'; end $$;
rollback;
\echo INTERN DEMO TESTS PASSED
