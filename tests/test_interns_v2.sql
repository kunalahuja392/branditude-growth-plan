-- Intern portal v2: groups, Growth Plan attendance link + on-time rule, group tasks & subtasks, summary, clients pipeline,
-- leaderboard by continued clients, live-price quotation, meetings (change / running late / WhatsApp buttons), WhatsApp queue.
--   psql -d bgp -f tests/test_interns_v2.sql   (runs inside a transaction and rolls back)
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
delete from in_wa_queue; delete from in_people; delete from in_groups;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000b001', 'v2.riya@example.test'), ('00000000-0000-0000-0000-00000000b002', 'v2.arjun@example.test'),
  ('00000000-0000-0000-0000-00000000b003', 'v2.neha@example.test') on conflict (id) do nothing;
-- Branditude's own Growth Plan business (for the attendance link)
insert into businesses (id, name, slug, owner_id) values ('00000000-0000-0000-0000-0000000bb001', 'Branditude Global', 'branditude-v2-test', '00000000-0000-0000-0000-00000000000a') on conflict do nothing;

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ declare g1 uuid; g2 uuid; r jsonb; begin
  insert into in_groups (no, name) values (1, 'Sales A') returning id into g1;
  insert into in_groups (no, name) values (2, 'Design') returning id into g2;
  insert into in_people (email, name, phone, group_id, stipend) values ('v2.riya@example.test', 'Riya Shah', '9876500001', g1, 5000),
    ('v2.arjun@example.test', 'Arjun Rao', '9876500002', g1, 5000), ('v2.neha@example.test', 'Neha Joshi', '9876500003', g2, 4000);
  r := in_link_business('00000000-0000-0000-0000-0000000bb001');
  assert (r->>'staff_added')::int = 3, 'interns became Growth Plan staff ' || r::text;
  assert (select count(*) from staff where business_id = '00000000-0000-0000-0000-0000000bb001' and designation like 'Intern%') = 3, 'staff rows';
  -- rules written into the Growth Plan module
  r := in_rules_save('{"shift_start": "10:00", "shift_end": "18:00", "grace": 15, "workdays": [1,2,3,4,5,6]}');
  assert (r->>'grace')::int = 15 and (r->>'linked')::boolean, 'rules ' || r::text;
  assert (select grace_minutes from att_settings where business_id = '00000000-0000-0000-0000-0000000bb001') = 15, 'grace in Growth Plan';
  -- change in Growth Plan shows in the portal
  update att_settings set grace_minutes = 20 where business_id = '00000000-0000-0000-0000-0000000bb001';
  assert (in_rules()->>'grace')::int = 20, 'Growth Plan change visible in portal';
end $$;

-- on-time rule: shift 10:00 + 20 min grace
do $$ declare riya uuid := (select id from in_people where name = 'Riya Shah'); begin
  assert in_late_min(riya, (current_date + time '10:15') at time zone 'Asia/Kolkata') = 0, 'within grace = on time';
  assert in_late_min(riya, (current_date + time '10:45') at time zone 'Asia/Kolkata') = 45, 'late by 45 from shift start';
end $$;

-- Riya checks in: written into Growth Plan attendance too
select pg_temp.as_user('00000000-0000-0000-0000-00000000b001');
do $$ declare a jsonb; begin
  a := in_check('office', '');
  assert a->>'check_in' is not null, 'checked in';
  assert (in_rules()->>'admin_phone') is null, 'interns do not see the admin phone';
end $$;
-- office location rule from Growth Plan
reset role;
do $$ begin assert (select count(*) from attendance where business_id = '00000000-0000-0000-0000-0000000bb001' and source = 'interns') = 1, 'mirrored to Growth Plan'; end $$;
update att_settings set geo_on = true, geo_lat = 21.1000, geo_lng = 79.0500, geo_radius = 150 where business_id = '00000000-0000-0000-0000-0000000bb001';
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000b002');
do $$ begin
  begin perform in_check('office', '', 21.2, 79.2); assert false, 'far from office'; exception when raise_exception then assert sqlerrm like 'You are % m from the office%', sqlerrm; end;
  perform in_check('office', '', 21.1003, 79.0501);
  assert (select count(*) from in_attendance where day = in_today()) = 1, 'Arjun in at the office (sees only his own)';
end $$;
-- Growth Plan manual edit flows back
reset role;
update attendance set check_out = check_in + interval '8 hours' where staff_id = (select staff_id from in_people where name = 'Arjun Rao');
do $$ begin assert (select check_out is not null from in_attendance where person_id = (select id from in_people where name = 'Arjun Rao') and day = in_today()), 'edit from Growth Plan synced'; end $$;

-- tasks: to a group, subtask to one intern, summary
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ declare g1 uuid := (select id from in_groups where no = 1); n int; par uuid; s jsonb; begin
  n := in_task_create('{}', jsonb_build_object('title', 'Call 20 cafés in Dharampeth', 'group_id', g1, 'start_date', in_today(), 'due_date', in_today() + 1,
     'transcript', 'Call twenty cafes', 'ref_link', 'https://docs.google.com/x', 'cred_email', 'leads@branditude.test', 'cred_password', 'shared-sheet-pass'));
  assert n = 2, 'group task to both members of group 1';
  select id into par from in_tasks where title like 'Call 20%' limit 1;
  n := in_task_create(array[(select id from in_people where name = 'Neha Joshi')], jsonb_build_object('title', 'Design the call script card', 'parent_id', par));
  assert n = 1 and (select parent_id from in_tasks where title like 'Design the call%') = par, 'subtask';
  begin perform in_task_create(array[(select id from in_people where name = 'Neha Joshi'), (select id from in_people where name = 'Riya Shah')], jsonb_build_object('title', 'x', 'parent_id', par)); assert false, 'subtask to one intern only';
  exception when raise_exception then null; end;
  begin perform in_task_create(array[(select id from in_people where name = 'Neha Joshi')], jsonb_build_object('title', 'x', 'start_date', in_today(), 'due_date', in_today() - 1)); assert false, 'due before start';
  exception when raise_exception then null; end;
  insert into in_tasks (person_id, title, due_date, group_id) values ((select id from in_people where name = 'Neha Joshi'), 'Old poster', in_today() - 2, (select id from in_groups where no = 2));
  s := in_task_summary();
  assert (s->>'total')::int = 4 and (s->>'overdue')::int = 1 and (s->>'pending')::int = 3, 'summary ' || s::text;
  assert jsonb_array_length(s->'groups') = 2, 'by group';
  assert (select count(*) from in_wa_queue where kind = 'in_task_assigned') = 3, 'task WhatsApp queued for each intern';
end $$;
-- Riya ticks "working on it"; she sees the login details of her task; Neha can't see Riya's tasks
select pg_temp.as_user('00000000-0000-0000-0000-00000000b001');
do $$ declare t uuid; begin
  select id into t from in_tasks where title like 'Call 20%' and person_id = in_my_id();
  perform in_task_move(t, 'doing');
  assert (select cred_password from in_tasks where id = t) = 'shared-sheet-pass', 'assignee sees task login';
  assert (in_task_summary() is null), 'unreachable';
exception when raise_exception then assert sqlerrm = 'Not allowed', 'interns cannot see the admin summary: ' || sqlerrm;
end $$;

-- clients: Riya adds her own, moves it along, can't touch Arjun's
do $$ declare c jsonb; begin
  c := in_client_save('{"name": "Dripin Cafe", "phone": "+91 99999 00001", "business": "Café"}');
  assert c->>'status' = 'validated' and c->>'person_id' = in_my_id()::text, 'added as own client';
  c := in_client_save(jsonb_build_object('id', c->>'id', 'status', 'demo_booked'));
  perform in_client_followup((c->>'id')::uuid, 'Sent menu photos');
  assert (select status from in_clients where id = (c->>'id')::uuid) = 'followed_up' and (select followups from in_clients where id = (c->>'id')::uuid) = 1, 'follow-up counted';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000b002');
do $$ begin
  assert (select count(*) from in_clients) = 0, 'Arjun cannot see Riya''s clients';
  begin perform in_client_save(jsonb_build_object('id', (select id from in_clients limit 1), 'status', 'dropped')); exception when others then null; end;
end $$;
reset role; do $$ begin assert (select status from in_clients where name = 'Dripin Cafe') = 'followed_up', 'unchanged by Arjun'; end $$;

-- quotation from the live price list, with a coupon
insert into packages (id, name, slug, monthly_price, yearly_price, discount_percent, active) values ('00000000-0000-0000-0000-0000000bb0a1', 'Growth V2', 'growth-v2-test', 1000, 10000, 10, true) on conflict do nothing;
insert into products (id, name, price, billing, active) values ('00000000-0000-0000-0000-0000000bb0a2', 'Instagram management V2', 5000, 'monthly', true) on conflict do nothing;
insert into promo_codes (code, type, value, active) values ('V2TEST20', 'percent', 20, true) on conflict do nothing;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000b001');
do $$ declare pl jsonb; q jsonb; c uuid := (select id from in_clients where name = 'Dripin Cafe'); begin
  pl := in_price_list();
  assert (select (x->>'monthly')::numeric from jsonb_array_elements(pl->'packages') x where x->>'name' = 'Growth V2') = 900, 'live package price after discount';
  assert (in_coupon('v2test20')->>'ok')::boolean and not (in_coupon('NOPE')->>'ok')::boolean, 'coupon check';
  q := in_quote_save(jsonb_build_object('client_id', c, 'coupon', 'V2TEST20', 'lines', jsonb_build_array(
        jsonb_build_object('kind', 'package', 'id', '00000000-0000-0000-0000-0000000bb0a1', 'billing', 'monthly'),
        jsonb_build_object('kind', 'product', 'id', '00000000-0000-0000-0000-0000000bb0a2', 'qty', 2))));
  assert (q->>'subtotal')::numeric = 10900 and (q->>'discount')::numeric = 2180, 'quote maths ' || q::text;
  assert (select status from in_clients where id = c) = 'quotation', 'client moved to quotation';
end $$;
-- price changes on the site are used for the next quote
reset role; update products set price = 6000 where id = '00000000-0000-0000-0000-0000000bb0a2';
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000b001');
do $$ declare q jsonb; begin
  q := in_quote_save(jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('kind', 'product', 'id', '00000000-0000-0000-0000-0000000bb0a2', 'price', 1))));
  assert (q->>'subtotal')::numeric = 6000, 'price from the live list, not from the browser';
  perform in_client_save(jsonb_build_object('id', (select id from in_clients where name = 'Dripin Cafe'), 'status', 'continued'));
  assert (select count(*) from in_wa_queue) = 0, 'interns cannot read the queue';
end $$;
reset role;
do $$ begin assert (select count(*) from in_wa_queue where kind = 'in_client_won' and to_phone = '918855837148') = 1, 'Kunal told when a client continues'; end $$;

-- leaderboard by continued clients, with target
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
do $$ declare r record; begin
  insert into in_targets (person_id, month, clients) values ((select id from in_people where name = 'Riya Shah'), date_trunc('month', in_today())::date, 5);
  select * into r from in_client_board() limit 1;
  assert r.name = 'Riya Shah' and r.continued = 1 and r.target = 5 and r.group_no = 1, 'board ' || row_to_json(r)::text;
end $$;

-- meetings: change time → guest asked with buttons; guest accepts; running late; reminders
do $$ declare m uuid; r jsonb; begin
  insert into in_meetings (title, with_name, with_phone, starts_at, place) values ('Website proposal', 'Mr. Sharma', '9822000011', now() + interval '140 minutes', 'Branditude office') returning id into m;
  perform in_meeting_late(m, 15, 'of heavy traffic');
  assert (select count(*) from in_wa_queue where kind = 'in_meeting_late' and to_phone = '919822000011') = 1, 'running-late message queued';
  r := in_meeting_change(m, now() + interval '1 day', 'A client call ran late');
  assert r->>'status' = 'change_requested', 'change requested';
  assert (select buttons from in_wa_queue where kind = 'in_meeting_change') = array['mtg_ok:' || m, 'mtg_alt:' || m], 'buttons carry the meeting';
end $$;
reset role;
do $$ declare m uuid := (select id from in_meetings where title = 'Website proposal'); r jsonb; begin
  assert in_wa_inbound('919800000000', 'mtg_ok:' || m, 'Accept') is null, 'a stranger cannot accept';
  r := in_wa_inbound('919822000011', 'mtg_ok:' || m, 'Accept new time');
  assert r->>'reply' like 'Thank you! Your meeting%' and (select status from in_meetings where id = m) = 'scheduled'
     and (select starts_at > now() + interval '20 hours' from in_meetings where id = m), 'guest accepted ' || r::text;
  assert (select count(*) from in_wa_queue where kind = 'in_meeting_update') = 1, 'Kunal told';
  r := in_wa_inbound('918855837148', 'mtg_move:' || m, 'Change time');
  assert r->>'reply' like '%interns.branditudeglobal.com/#calendar%', 'owner gets the change link';
  -- reminders: owner 2.5 h before, guest 2 h before
  update in_meetings set starts_at = now() + interval '100 minutes' where id = m;
  perform count(*) from in_wa_tick();
  assert (select rem_owner_at is not null and rem_guest_at is not null from in_meetings where id = m), 'both reminders';
  assert (select buttons from in_wa_queue where kind = 'in_meeting_owner') = array['mtg_keep:' || m, 'mtg_move:' || m], 'owner buttons';
  -- guest suggests another time by text
  update in_meetings set status = 'change_requested', new_starts_at = now() + interval '2 days' where id = m;
  perform in_wa_inbound('919822000011', 'mtg_alt:' || m, 'Suggest another time');
  r := in_wa_inbound('919822000011', null, 'Monday 5 pm works for me');
  assert (select guest_reply from in_meetings where id = m) = 'Monday 5 pm works for me' and r->>'reply' like 'Thank you!%', 'suggestion saved';
end $$;

-- due-tomorrow reminder and the end-of-day summary
do $$ begin
  update in_settings set summary_time = '00:00', summary_sent_on = null, workdays = '{0,1,2,3,4,5,6}';
  update in_wa_queue set status = 'sent';
  perform count(*) from in_wa_tick();
  assert (select count(*) from in_wa_queue where kind = 'in_daily_summary') = 1, 'summary queued';
  perform count(*) from in_wa_tick();
  assert (select count(*) from in_wa_queue where kind = 'in_daily_summary') = 1, 'summary once a day';
  if (now() at time zone 'Asia/Kolkata')::time >= '10:00' then
    assert (select count(*) from in_wa_queue where kind = 'in_task_due') = 2, 'deadline-tomorrow reminders';
  end if;
  perform in_wa_done((select id from in_wa_queue where kind = 'in_daily_summary'), 'waiting', 'template pending');
  assert (select status = 'queued' and send_after > now() from in_wa_queue where kind = 'in_daily_summary'), 'waits for template approval';
end $$;

\echo INTERN V2 TESTS PASSED
rollback;
