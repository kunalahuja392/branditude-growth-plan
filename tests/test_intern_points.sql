-- Interns: 1 point per regular task, extra tasks to accept, ranking and rewards.
--   psql -d bgp -f tests/test_intern_points.sql   (rolls back)
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
create function pg_temp.fails(q text, msg text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then if sqlerrm not like msg then raise exception 'wrong error: % (wanted %)', sqlerrm, msg; end if; return; end;
  raise exception 'should have failed: %', q; end $$;
delete from in_wa_queue; delete from in_people; delete from in_groups; delete from in_extra;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000d101', 'pt.riya@example.test'), ('00000000-0000-0000-0000-00000000d102', 'pt.arjun@example.test') on conflict (id) do nothing;
insert into in_people (id, email, name, phone, user_id) values ('00000000-0000-0000-0000-0000000000d1', 'pt.riya@example.test', 'Riya Shah', '9876500101', '00000000-0000-0000-0000-00000000d101'),
  ('00000000-0000-0000-0000-0000000000d2', 'pt.arjun@example.test', 'Arjun Rao', '9876500102', '00000000-0000-0000-0000-00000000d102');
-- before the start day approvals keep the older points and don't count
update in_settings set points_from = in_today() + 1 where id = 1;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ declare t jsonb; begin
  perform in_task_create(array['00000000-0000-0000-0000-0000000000d1'::uuid], '{"title": "Old", "points": "20"}');
  t := in_task_review((select id from in_tasks where title = 'Old'), true);
  assert (t->>'awarded')::int = 20, 'older points before the start day';
  assert (select points from in_points_board() where name = 'Riya Shah') = 0, 'not counted before the start day';
end $$;
reset role; update in_tasks set reviewed_at = now() - interval '2 days' where title = 'Old'; update in_settings set points_from = in_today() where id = 1; delete from in_wa_queue;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ declare t jsonb; e uuid; begin
  assert (select awarded from in_tasks where title = 'Old') = 20, 'older points stay on record';
  perform in_task_create(array['00000000-0000-0000-0000-0000000000d1'::uuid], '{"title": "Regular old form", "points": "50"}');
  perform in_task_create(array['00000000-0000-0000-0000-0000000000d1'::uuid], '{"title": "Regular", "worth": "1"}');
  perform in_task_create(array['00000000-0000-0000-0000-0000000000d1'::uuid], '{"title": "Shoot", "worth": "30"}');
  assert (select worth is null from in_tasks where title = 'Regular old form'), 'no worth from the older form';
  assert (select count(*) from in_wa_queue) = 3, 'assigned tasks ping';
  t := in_task_review((select id from in_tasks where title = 'Regular old form'), true); assert (t->>'awarded')::int = 1, 'regular = 1';
  t := in_task_review((select id from in_tasks where title = 'Regular'), true); assert (t->>'awarded')::int = 1, 'regular = 1 (new form)';
  assert (select points from in_points_board() where name = 'Riya Shah') = 2, 'only approved work counts';
  t := in_task_review((select id from in_tasks where title = 'Shoot'), true); assert (t->>'awarded')::int = 30, 'extra = 30';
  -- offers: one place for everyone, one for Riya only
  perform in_extra_save('{"title": "Pitch at 6 pm", "worth": 25, "everyone": true, "slots": 1}');
  perform in_extra_save('{"title": "8 am call", "worth": 20, "people": ["00000000-0000-0000-0000-0000000000d1"]}');
  perform pg_temp.fails($q$select in_extra_save('{"title": "Nobody", "worth": 5}')$q$, 'Choose who%');
  perform pg_temp.fails($q$select in_extra_save('{"title": "No points", "everyone": true}')$q$, 'Points must%');
  assert (select count(*) from in_wa_queue) = 3, 'offers send no WhatsApp';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000d102');
do $$ begin
  assert (select count(*) from in_extra) = 1, 'Arjun does not see an offer made to Riya';
  assert jsonb_array_length(in_points_me()->'offers') = 1, 'one offer';
  assert (select bool_and(free is null) from in_points_board()), 'balances are not shown to interns';
  assert (select place from in_points_board() where name = 'Riya Shah') = 1, 'interns see the ranking';
  perform pg_temp.fails($q$select in_extra_save('{"title": "x", "worth": 500, "everyone": true}')$q$, 'Only the admin%');
  perform pg_temp.fails($q$insert into in_rewards (title, cost) values ('Free', 1)$q$, '%row-level security%');
  perform pg_temp.fails($q$insert into in_redeems (person_id, title, cost) values ('00000000-0000-0000-0000-0000000000d2', 'x', 1)$q$, 'permission denied%');
  perform pg_temp.fails($q$select in_points_free('00000000-0000-0000-0000-0000000000d1')$q$, 'permission denied%');
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000d101');
do $$ declare o uuid; t uuid; begin
  select id into o from in_extra where title = 'Pitch at 6 pm';
  t := in_extra_answer(o, true);
  assert (select worth = 25 and status = 'todo' and created_by = '00000000-0000-0000-0000-00000000000a' from in_tasks where id = t), 'accepted offer is a task from the admin';
  perform pg_temp.fails(format('select in_extra_answer(%L, true)', o), 'You already%');
  perform pg_temp.fails(format('select in_task_review(%L, true)', t), 'Only the person%');       -- can't approve own extra task
  perform in_extra_answer((select id from in_extra where title = '8 am call'), false);
  assert jsonb_array_length(in_points_me()->'offers') = 0, 'answered offers are gone';
  -- a task an intern makes for themselves earns nothing
  perform in_task_create(array['00000000-0000-0000-0000-0000000000d1'::uuid], '{"title": "Mine", "worth": "500", "points": "500"}');
  assert ((in_task_review((select id from in_tasks where title = 'Mine'), true, '', 500))->>'awarded')::int = 0, 'no points for own tasks';
  assert (in_points_me()->>'free')::int = 32, 'balance';
  perform pg_temp.fails($q$select in_redeem_ask((select id from in_rewards where days_off = 1), in_today() + 1)$q$, 'You need 100%');
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000d102');
do $$ begin perform pg_temp.fails($q$select in_extra_answer((select id from in_extra where title = 'Pitch at 6 pm'), true)$q$, 'Someone else%'); end $$;
-- rewards
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin perform in_task_review((select id from in_tasks where title = 'Pitch at 6 pm'), true, '', 80); update in_rewards set cost = 60 where days_off = 1; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000d101');
do $$ declare w uuid; d date := in_next_workday(in_today()); r uuid; begin
  select id into w from in_rewards where days_off = 1;
  assert (in_points_me()->>'free')::int = 112, '32 + 80';
  perform pg_temp.fails(format('select in_redeem_ask(%L)', w), 'Choose a day%');
  r := in_redeem_ask(w, d, 'Family function');
  assert (in_points_me()->>'free')::int = 52, 'held while waiting';
  perform pg_temp.fails(format('select in_redeem_ask(%L, %L)', w, d), 'You need%');
  perform pg_temp.fails(format('select in_redeem_decide(%L, true)', r), 'Only the admin%');
  perform in_redeem_cancel(r); assert (in_points_me()->>'free')::int = 112, 'cancel gives them back';
  perform in_redeem_ask(w, d);
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ declare r uuid; begin
  assert (in_points_me()->>'waiting')::int = 1, 'admin sees it waiting';
  select id into r from in_redeems where status = 'pending';
  perform in_redeem_decide(r, true, 'Enjoy');
  perform pg_temp.fails(format('select in_redeem_decide(%L, false)', r), 'This request was already%');
  assert (select a.leave from in_attendance a join in_redeems x on x.day = a.day and x.person_id = a.person_id where x.id = r) = 'paid', 'paid leave saved';
  assert (select free from in_points_board() where name = 'Riya Shah') = 52, 'spent';
  assert (select points from in_points_board() where name = 'Riya Shah') = 112, 'spending does not lower the ranking';
end $$;
-- intern of the week: only that week's points; equal points and tasks share it
reset role;
do $$ declare mon date := date_trunc('week', in_today())::date; begin
  update in_settings set points_from = mon - 14 where id = 1; delete from in_tasks;
  insert into in_tasks (person_id, title, status, points, awarded, reviewed_at, created_by)
  select p::uuid, 'w', 'done', a, a, (mon + d + time '10:00') at time zone 'Asia/Kolkata', '00000000-0000-0000-0000-00000000000a' from (values
    ('00000000-0000-0000-0000-0000000000d1', 90, -8), ('00000000-0000-0000-0000-0000000000d1', 5, -7), ('00000000-0000-0000-0000-0000000000d2', 3, -1), ('00000000-0000-0000-0000-0000000000d2', 2, -1),
    ('00000000-0000-0000-0000-0000000000d1', 1, 0), ('00000000-0000-0000-0000-0000000000d2', 1, 0)) v(p, a, d);
end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000d101');
do $$ declare w jsonb := in_points_me()->'week'; begin
  assert jsonb_array_length(w->'last'->'people') = 1 and w->'last'->'people'->0->>'name' = 'Arjun Rao', 'last week: 5 each, Arjun did more tasks; the 90 is from the week before';
  assert jsonb_array_length(w->'now'->'people') = 2, 'a full tie is shared';
end $$;
reset role; set role anon;
do $$ begin perform pg_temp.fails('select in_points_me()', 'permission denied%'); perform pg_temp.fails('select * from in_extra', 'permission denied%'); end $$;
reset role;
select 'intern points tests PASSED';
rollback;
