-- Intern portal: login matching by email, check in/out, daily report, tasks for everyone (voice/photo files), review & points,
-- leaderboard, privacy between interns.   psql -d bgp -f tests/test_interns.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
delete from in_people;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000a001', 'riya.intern@example.test'), ('00000000-0000-0000-0000-00000000a002', 'arjun.intern@example.test'),
  ('00000000-0000-0000-0000-00000000a003', 'himanshu.mentor@example.test'), ('00000000-0000-0000-0000-00000000a004', 'stranger@example.test')
on conflict (id) do nothing;

-- Branditude team login (super admin) adds people
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ begin
  assert in_mgr(), 'team login manages';
  insert into in_people (email, name, team, college, stipend, mentor_name) values ('Riya.Intern@example.test', 'Riya Shah', 'Design', 'GHRCE Nagpur', 5000, 'Himanshu Pimpalkar'), ('arjun.intern@example.test', 'Arjun Rao', 'Video', 'VNIT', 4000, '');
  insert into in_people (email, name, role, team) values ('himanshu.mentor@example.test', 'Himanshu Pimpalkar', 'mentor', 'Design');
end $$;

-- Riya signs in: matched by email, checks in, sends report
select pg_temp.as_user('00000000-0000-0000-0000-00000000a001');
do $$ declare me jsonb; a jsonb; begin
  me := in_me();
  assert me->'person'->>'name' = 'Riya Shah' and not (me->>'manager')::boolean, 'matched by email ' || me::text;
  assert (select user_id from in_people where name = 'Riya Shah') = '00000000-0000-0000-0000-00000000a001', 'login linked';
  a := in_check('remote', 'Working from home');
  assert a->>'check_in' is not null and a->>'mode' = 'remote', 'checked in';
  begin perform in_check(); assert false, 'checkout within a minute'; exception when raise_exception then null; end;
  perform in_report_save('{"done": "Made 3 Instagram posts for Dripin", "next": "Reel edit", "hours": 6}');
  perform in_report_save('{"done": "Made 4 Instagram posts for Dripin", "hours": 7}');
  assert (select count(*) from in_reports) = 1 and (select hours from in_reports) = 7, 'one report per day, updated';
  -- privacy: Riya sees only her own row, stipend of others hidden
  assert (select count(*) from in_people) = 1, 'interns see only their own row';
  assert (select count(*) from in_people_public()) = 3, 'names list for everyone';
end $$;
reset role; update in_attendance set check_in = check_in - interval '8 hours';   -- pretend she came in this morning
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000a001');
do $$ declare a jsonb; arjun uuid; riya uuid; n int; begin
  a := in_check();
  assert a->>'check_out' is not null, 'checked out';
  begin perform in_check(); assert false, 'third tap'; exception when raise_exception then null; end;
  -- interns can send tasks to each other (no points), with a voice note in their own folder only
  select id into arjun from in_people_public() where name = 'Arjun Rao';
  select id into riya from in_people_public() where name = 'Riya Shah';
  n := in_task_create(array[arjun], jsonb_build_object('title', 'Send me the reel cut', 'points', 50,
        'files', jsonb_build_array(jsonb_build_object('kind', 'voice', 'path', '00000000-0000-0000-0000-00000000a001/v1.webm'))));
  assert n = 1 and (select points from in_tasks where title = 'Send me the reel cut') = 0, 'intern task has no points';
  begin perform in_task_create(array[arjun], jsonb_build_object('title', 'x', 'files', jsonb_build_array(jsonb_build_object('kind', 'photo', 'path', 'someone-else/p.jpg')))); assert false, 'other folder'; exception when raise_exception then null; end;
  begin perform in_task_create('{}', '{"title":"x"}'); assert false; exception when raise_exception then null; end;
  begin insert into in_tasks (person_id, title) values (riya, 'self points'); assert false, 'direct insert'; exception when insufficient_privilege then null; end;
end $$;

-- mentor assigns with points; Riya works and submits; mentor reviews
select pg_temp.as_user('00000000-0000-0000-0000-00000000a003');
do $$ declare riya uuid; begin
  perform in_me();   -- first sign-in links the login
  assert in_mgr(), 'mentor manages';
  select id into riya from in_people where name = 'Riya Shah';
  assert (select stipend from in_people where id = riya) = 5000, 'mentor sees stipend';
  perform in_task_create(array[riya, (select id from in_people where name = 'Arjun Rao')], '{"title": "Dripin festive creatives", "points": 30, "priority": "high", "files": [{"kind": "photo", "path": "00000000-0000-0000-0000-00000000a003/ref.jpg"}]}');
  assert (select count(*) from in_tasks where title = 'Dripin festive creatives') = 2, 'sent to two';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000a001');
do $$ declare t uuid; begin
  assert (select count(*) from in_tasks) = 2, 'Riya sees her task and the one she sent ' || (select count(*) from in_tasks);
  select id into t from in_tasks where title = 'Dripin festive creatives';
  perform in_task_move(t, 'doing');
  begin perform in_task_move(t, 'review'); assert false, 'submit needs link or note'; exception when raise_exception then null; end;
  perform in_task_move(t, 'review', 'https://canva.com/design/abc', 'Done, 5 posts');
  begin perform in_task_review(t, true, 'Self approve', 30); assert false, 'intern approved own'; exception when raise_exception then null; end;
  begin update in_tasks set status = 'done', awarded = 999 where id = t; assert not found, 'direct update blocked'; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000a003');
do $$ declare t uuid; r record; begin
  select id into t from in_tasks where title = 'Dripin festive creatives' and person_id = (select id from in_people where name = 'Riya Shah');
  perform in_task_review(t, true, 'Great work', 40);
  assert (select status || awarded from in_tasks where id = t) = 'done40', 'approved with points';
  select * into r from in_leaderboard() where name = 'Riya Shah';
  assert r.points = 40 + 2 and r.reports = 0, 'pending report earns nothing ' || r::text;
  begin perform in_report_review(array[(select id from in_reports limit 1)], false, ''); assert false, 'send back needs a reason'; exception when raise_exception then null; end;
  assert in_report_review(array[(select id from in_reports limit 1)], false, 'Add the post links') = 1, 'returned';
  assert (select status from in_reports limit 1) = 'returned', 'status returned';
  begin update in_reports set status = 'approved'; assert false, 'direct status change'; exception when insufficient_privilege then null; end;
  update in_reports set comment = 'Nice' where person_id = (select id from in_people where name = 'Riya Shah');
  assert found, 'mentor comments on report';
  assert in_report_review(array[(select id from in_reports limit 1)], true) = 1, 'approved';
  select * into r from in_leaderboard() where name = 'Riya Shah';
  assert r.points = 40 + 2 + 1 and r.tasks_done = 1 and r.days = 1 and r.reports = 1, 'leaderboard ' || r::text;
end $$;
-- Arjun approves the task Riya sent? No: only sender or mentor. Riya (sender) approves Arjun's work, 0 points
select pg_temp.as_user('00000000-0000-0000-0000-00000000a002');
do $$ declare t uuid; begin
  perform in_me();
  select id into t from in_tasks where title = 'Send me the reel cut';
  perform in_task_move(t, 'review', 'https://drive.google.com/x');
  begin perform in_task_review(t, true); assert false, 'assignee approved'; exception when raise_exception then null; end;
  assert (select count(*) from in_reports) = 0, 'Arjun cannot see Riya''s report';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000a001');
do $$ begin
  begin perform in_report_review(array[(select id from in_reports limit 1)], true); assert false, 'intern approved report'; exception when raise_exception then null; end;
  perform in_report_save('{"done": "Made 4 Instagram posts for Dripin, links added", "hours": 7}');
  assert (select status from in_reports limit 1) = 'pending', 'edit goes back for approval';
  perform in_task_review((select id from in_tasks where title = 'Send me the reel cut'), true, 'Thanks', 100);
  assert (select awarded from in_tasks where title = 'Send me the reel cut') = 0, 'sender cannot give points';
end $$;
-- stranger and anon
select pg_temp.as_user('00000000-0000-0000-0000-00000000a004');
do $$ begin
  assert (in_me())->'person' = 'null'::jsonb and not ((in_me())->>'manager')::boolean, 'stranger not on list';
  begin perform in_check(); assert false; exception when raise_exception then null; end;
  assert (select count(*) from in_people_public()) = 0 and (select count(*) from in_leaderboard()) = 0 and (select count(*) from in_tasks) = 0, 'stranger sees nothing';
end $$;
-- email: inbound routing by mail name, privacy, de-duplication, default names
reset role;
do $$ declare n int; p jsonb := '{"MessageId":"<m1@gmail.com>","From":{"Address":"client@gmail.com","Name":"Client"},"To":[{"Address":"Riya@team.branditudeglobal.com","Name":"Riya"},{"Address":"nobody@team.branditudeglobal.com"}],"Cc":[{"Address":"arjun@team.branditudeglobal.com"},{"Address":"riya@team.branditudeglobal.com"}],"Subject":"Logo files","RawTextBody":"Please see","RawHtmlBody":"<p>Please see</p>"}';
begin
  assert (select mail_name from in_people where name = 'Riya Shah') = 'riya', 'default mail name';
  insert into in_people (email, name) values ('riya2@example.test', 'Riya Singh');
  assert (select mail_name from in_people where email = 'riya2@example.test') = 'riya.singh', 'clash uses first.last';
  begin update in_people set mail_name = 'Bad Name!' where email = 'riya2@example.test'; assert false, 'bad mail name'; exception when check_violation then null; end;
  n := in_mail_ingest(p); assert n = 2, 'riya + arjun once each, nobody dropped: ' || n;
  assert in_mail_ingest(p) = 0, 'same message not stored twice';
  assert array_length(in_mail_owners(p), 1) = 2, 'owners';
  perform in_mail_sent((select id from in_people where name = 'Riya Shah'), '{"message_id":"<s1@team.branditudeglobal.com>","from_addr":"riya@team.branditudeglobal.com","to":[{"Address":"client@gmail.com"}],"subject":"Re: Logo files","text":"Done"}');
  assert in_mail_sent_today((select id from in_people where name = 'Riya Shah')) = 1, 'sent today';
end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000a001');
do $$ begin
  assert (select count(*) from in_mail) = 2 and in_mail_unread() = 1, 'Riya sees her inbox + sent only';
  update in_mail set read = true where folder = 'inbox'; assert in_mail_unread() = 0, 'marked read';
  begin update in_mail set subject = 'x'; assert false, 'edit mail'; exception when insufficient_privilege then null; end;
  begin insert into in_mail (person_id, folder, message_id, from_addr) values ((select id from in_people where user_id = auth.uid()), 'inbox', 'x', 'x'); assert false, 'fake mail'; exception when insufficient_privilege then null; end;
  begin perform in_mail_ingest('{}'); assert false; exception when insufficient_privilege then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000a003');
do $$ begin assert (select count(*) from in_mail) = 0, 'mentor cannot read interns mail'; end $$;
reset role; set role anon;
do $$ begin begin perform 1 from in_people; assert false; exception when insufficient_privilege then null; end;
  begin perform in_me(); assert false; exception when insufficient_privilege then null; end; end $$;
reset role;
\echo INTERN TESTS PASSED

-- 083: starting-password flag clears only for the signed-in person; helper functions are service-only
do $$ declare u uuid; begin
  select user_id into u from in_people where user_id is not null limit 1;
  update in_people set must_change_pw = true where user_id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform in_pw_changed();
  if (select must_change_pw from in_people where user_id = u) then raise exception 'in_pw_changed did not clear the flag'; end if;
  if has_function_privilege('authenticated', 'public.in_auth_user(text)', 'execute') then raise exception 'in_auth_user exposed'; end if;
  if has_function_privilege('authenticated', 'public.in_mgr_of(uuid)', 'execute') then raise exception 'in_mgr_of exposed'; end if;
  raise notice 'intern import: ok';
end $$;
