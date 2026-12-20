-- Interns: hidden tasks show only from their start date; feedback admin → intern / group / all and intern → admin.
--   psql -d bgp -f tests/test_intern_hidden_feedback.sql   (rolls back)
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
delete from in_wa_queue; delete from in_people; delete from in_groups;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000c101', 'hf.riya@example.test'), ('00000000-0000-0000-0000-00000000c102', 'hf.arjun@example.test') on conflict (id) do nothing;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ declare g uuid; riya uuid; arjun uuid; n int; begin
  insert into in_groups (no, name) values (1, 'Sales') returning id into g;
  insert into in_people (email, name, phone, group_id, user_id) values ('hf.riya@example.test', 'Riya Shah', '9876500101', g, '00000000-0000-0000-0000-00000000c101') returning id into riya;
  insert into in_people (email, name, phone, user_id) values ('hf.arjun@example.test', 'Arjun Rao', '9876500102', '00000000-0000-0000-0000-00000000c102') returning id into arjun;
  n := in_task_create(array[riya, arjun], jsonb_build_object('title', 'Tomorrow hidden', 'start_date', in_today() + 1, 'hidden', true));
  n := in_task_create(array[riya], jsonb_build_object('title', 'Tomorrow open', 'start_date', in_today() + 1));
  n := in_task_create(array[riya], jsonb_build_object('title', 'Today hidden flag ignored', 'start_date', in_today(), 'hidden', true));
  assert (select count(*) from in_wa_queue where kind = 'in_task_assigned') = 2, 'no WhatsApp yet for hidden tasks';
  assert (select count(*) from in_tasks where hidden) = 2, 'two hidden rows';
  n := in_feedback_post(array[riya], '{"kind": "praise", "body": "Great reel today"}');
  n := in_feedback_post('{}', jsonb_build_object('group_id', g, 'kind', 'improve', 'body', 'Reply to leads faster'));
  n := in_feedback_post('{}', '{"everyone": true, "body": "Office closed Monday"}'); assert n = 2, 'everyone';
end $$;
-- Riya sees the open task but not the hidden one
select pg_temp.as_user('00000000-0000-0000-0000-00000000c101');
do $$ declare f uuid; begin
  assert (select count(*) from in_tasks where title = 'Tomorrow hidden') = 0, 'hidden task not visible before its day';
  assert (select count(*) from in_tasks where title = 'Tomorrow open') = 1, 'open future task visible';
  assert (select count(*) from in_tasks where title = 'Today hidden flag ignored') = 1, 'today task visible';
  assert (select count(*) from in_feedback) = 3, 'Riya sees her 3 feedbacks';
  select id into f from in_feedback limit 1; perform in_feedback_seen(f); assert (select seen_at from in_feedback where id = f) is not null, 'seen';
  perform in_feedback_post('{}', '{"body": "Can we get more design tasks?"}');
  begin perform in_task_create(array[(select id from in_people where name = 'Riya Shah')], '{"title": "x", "start_date": "2099-01-01", "hidden": true}'); raise exception 'intern made hidden task';
  exception when others then if sqlerrm not like 'Only the admin%' then raise; end if; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000c102');
do $$ begin assert (select count(*) from in_feedback) = 1, 'Arjun sees only his own (everyone) feedback'; end $$;
-- the day comes: visible, and the WhatsApp goes out from 9 am
reset role;
update in_tasks set start_date = in_today() where title = 'Tomorrow hidden';
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000c101');
do $$ begin assert (select count(*) from in_tasks where title = 'Tomorrow hidden') = 1, 'visible on its day'; end $$;
reset role;
do $$ begin
  perform in_wa_tick();
  if (now() at time zone 'Asia/Kolkata')::time >= '09:00' then
    assert (select count(*) from in_wa_queue where kind = 'in_task_assigned') = 4, 'released tasks notified';
    assert not exists (select 1 from in_tasks where notify_pending), 'flags cleared';
  end if;
  assert (select count(*) from in_feedback where to_person is null) = 1, 'feedback to admin stored';
end $$;
select 'intern hidden tasks + feedback tests PASSED';
rollback;
