-- Interns: extra roles, day off (as a leave request) and details.   psql -d bgp -f tests/test_intern_choices.sql   (rolls back)
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
delete from in_wa_queue; delete from in_people;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000c201', 'ch.riya@example.test'), ('00000000-0000-0000-0000-00000000c202', 'ch.arjun@example.test') on conflict (id) do nothing;
insert into in_people (email, name, user_id) values ('ch.riya@example.test', 'Riya Shah', '00000000-0000-0000-0000-00000000c201'), ('ch.arjun@example.test', 'Arjun Rao', '00000000-0000-0000-0000-00000000c202');
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000c201');
do $$ declare bad boolean := false; r uuid; begin
  perform in_choices_save(jsonb_build_object('roles', '["sales","edit","sales"]'::jsonb, 'day_off', in_today() + 1, 'details', '{"hours":"4"}'::jsonb));
  assert (select roles = '{edit,sales}' and details->>'hours' = '4' from in_choices), 'saved';
  assert (select count(*) from in_requests where status = 'pending' and day_from = in_today() + 1) = 1, 'leave request made';
  perform in_choices_save(jsonb_build_object('roles', '["ugc"]'::jsonb, 'day_off', in_today() + 2));
  assert (select count(*) from in_requests where status = 'pending') = 1 and (select count(*) from in_requests where status = 'cancelled') = 1, 'old request replaced';
  perform in_choices_save(jsonb_build_object('roles', '["ugc","legal"]'::jsonb, 'day_off', in_today() + 2));
  assert (select count(*) from in_requests) = 2, 'same day makes no new request';
  begin perform in_choices_save('{"roles":[]}'); exception when others then bad := true; end; assert bad, 'needs a role'; bad := false;
  begin perform in_choices_save('{"roles":["boss"]}'); exception when others then bad := true; end; assert bad, 'unknown role'; bad := false;
  begin update in_choices set roles = '{sales}'; exception when others then bad := true; end; assert bad, 'no direct write';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000c202');
do $$ begin assert (select count(*) from in_choices) = 0, 'cannot see others'; end $$;
reset role; update in_requests set status = 'approved' where status = 'pending';
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000c201');
do $$ declare bad boolean := false; begin
  begin perform in_choices_save(jsonb_build_object('roles', '["ugc"]'::jsonb, 'day_off', in_today() + 1)); exception when others then bad := true; end; assert bad, 'approved day is fixed';
  perform in_choices_save(jsonb_build_object('roles', '["ugc"]'::jsonb, 'day_off', in_today() + 2));
end $$;
rollback;
\echo INTERN CHOICES TESTS PASSED
