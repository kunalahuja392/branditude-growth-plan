-- Intern portal CRM: leads come in by themselves (only when switched on), no duplicates, equal turns, follow-up dates, pool, permissions.
--   psql -d bgp -f tests/test_intern_crm.sql   (runs inside a transaction and rolls back)
\set ON_ERROR_STOP 1
\set QUIET 1
begin;
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
delete from in_lead_links; delete from in_clients; delete from in_wa_queue; delete from in_sales_team; delete from in_people; delete from site_leads; delete from bg_enquiries; delete from leads;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000c000','crm.admin@example.test'), ('00000000-0000-0000-0000-00000000c001','crm.a@example.test'),
  ('00000000-0000-0000-0000-00000000c002','crm.b@example.test'), ('00000000-0000-0000-0000-00000000c003','crm.c@example.test') on conflict do nothing;
insert into profiles (id, role) values ('00000000-0000-0000-0000-00000000c000','super_admin') on conflict (id) do update set role = 'super_admin';
insert into in_people (id, user_id, email, name) values ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-00000000c001','crm.a@example.test','Asha'),
  ('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-00000000c002','crm.b@example.test','Bala'), ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-00000000c003','crm.c@example.test','Chitra');
insert into in_sales_team (person_id, until) values ('00000000-0000-0000-0000-0000000000a1', in_today() + 5), ('00000000-0000-0000-0000-0000000000a2', in_today() + 5), ('00000000-0000-0000-0000-0000000000a3', in_today() - 1);

-- off after install: leads stay where they were
do $$ begin
  assert (select not auto_on from in_crm), 'installed switched off';
  perform site_lead_submit('{"name":"Early Bird","phone":"9000000001","need":"QR menu"}');
  insert into bg_enquiries (name, email) values ('Old Mail', 'old@example.test');
  assert (select count(*) from in_clients) = 0 and (select status from site_leads) = 'new', 'nothing moves while off';
  assert in_crm_sweep() = 0, 'the timer does nothing while off';
end $$;

-- only the admin can switch it on
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000c001');
do $$ begin
  begin perform in_crm_set('{"on":true}'); assert false; exception when raise_exception then null; end;
  begin perform in_crm_bring_in(); assert false; exception when raise_exception then null; end;
  begin perform in_clients_assign('{}'); assert false; exception when raise_exception then null; end;
  begin perform in_crm_take_in('website', gen_random_uuid()); assert false; exception when insufficient_privilege then null; end;
  begin perform * from in_crm_feed(); assert false; exception when insufficient_privilege then null; end;
  begin perform * from in_lead_links; assert false; exception when insufficient_privilege then null; end;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000c000');
do $$ declare s jsonb; begin
  s := in_crm_set('{"on":true}');
  assert (s->>'on')::boolean and (s->'waiting'->>'website')::int = 1 and (s->'waiting'->>'branditude')::int = 1 and jsonb_array_length(s->'team') = 2, 'state ' || s::text;
  begin perform in_crm_set('{"sources":["x"]}'); assert false; exception when raise_exception then null; end;
end $$;

-- every website: straight into the CRM, in equal turns, due today
reset role; set role anon; select pg_temp.as_user('');
select site_lead_submit('{"name":"Ravi","phone":"9000000002","business":"Ravi Cafe","city":"Nagpur","need":"QR menu","message":"call me"}') \g /dev/null
select submit_lead('{"business_name":"Meena Salon","contact_name":"Meena","phone":"+919000000003","city":"Nagpur","source":"enquiry"}') \g /dev/null
reset role;
insert into bg_enquiries (name, phone, email, service) values ('Farah', '9000000004', 'farah@example.test', 'SEO');
insert into bg_enquiries (name, phone, is_test) values ('Tester', '9000000005', true);
do $$ declare c in_clients; begin
  assert (select count(*) from in_clients) = 3, 'three leads, no test entry';
  select * into c from in_clients where name = 'Ravi';
  assert c.source = 'website' and c.status = 'validated' and c.next_follow = in_today() and c.city = 'Nagpur' and c.notes like '%QR menu%call me', 'website ' || to_jsonb(c)::text;
  assert (select client_id = c.id and status = 'taken' and taken_by = c.person_id from site_leads where name = 'Ravi'), 'lead linked';
  assert (select source from in_clients where name = 'Meena') = 'scale_enquiry' and (select email from in_clients where name = 'Farah') = 'farah@example.test', 'other sites';
  assert (select array_agg(n order by n) from (select count(*) n from in_clients group by person_id) x) = '{1,2}', 'equal turns, not the expired one';
  assert (select status from site_leads where name = 'Early Bird') = 'new', 'earlier leads wait for the admin';
  assert (select count(*) from in_wa_queue) = 0, 'no message goes out';
end $$;

-- the same person again (other site, other phone format): no second client, owner and status stay, sale date stays
update in_clients set person_id = '00000000-0000-0000-0000-0000000000a2', status = 'continued', continued_at = now() - interval '9 days', status_at = now() - interval '9 days' where name = 'Ravi';
insert into bg_enquiries (name, phone, email, service) values ('Ravi K', '+91 90000 00002', 'ravi@example.test', 'SEO');
do $$ declare c in_clients; begin
  select * into c from in_clients where name = 'Ravi';
  assert (select count(*) from in_clients) = 3 and c.enquiries = 2 and c.email = 'ravi@example.test' and c.status = 'continued' and c.next_follow = in_today(), 'merged ' || to_jsonb(c)::text;
  assert c.person_id = '00000000-0000-0000-0000-0000000000a2' and c.continued_at < now() - interval '8 days', 'owner and sale date kept';
  assert not exists (select 1 from in_client_log where client_id = c.id and status = 'continued'), 'the challenge sees no new sale';
end $$;
-- by email only
insert into bg_enquiries (name, email) values ('Farah again', 'FARAH@example.test');
do $$ begin assert (select enquiries from in_clients where name = 'Farah') = 2 and (select count(*) from in_clients) = 3, 'email match'; end $$;

-- earlier leads: brought in once, by the admin
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000c000');
do $$ begin assert in_crm_bring_in() = 2, 'two earlier leads'; assert in_crm_bring_in() = 0, 'only once'; assert (in_crm_state()->'waiting') = '{}', 'none waiting'; end $$;
reset role;

-- a broken CRM never blocks a website form, and the timer picks the lead up later
alter table in_clients add constraint crm_break check (name <> 'Stuck');
do $$ begin perform site_lead_submit('{"name":"Stuck","phone":"9000000006"}'); assert (select status from site_leads where name = 'Stuck') = 'new', 'form saved'; end $$;
alter table in_clients drop constraint crm_break;
do $$ begin assert in_crm_sweep() = 1, 'picked up later'; assert (select count(*) from in_clients where name = 'Stuck') = 1, 'once'; end $$;

-- first come, first served: phone hidden, one winner
update in_crm set share = 'pick';
do $$ begin perform site_lead_submit('{"name":"Pool","phone":"9000000007"}'); end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-00000000c001');
do $$ declare l jsonb; r jsonb; begin
  select x into l from jsonb_array_elements(in_leads()->'leads') x where x->>'name' = 'Pool' and x->>'status' = 'new';
  assert l->>'phone' like '%••••%' and (select count(*) from in_clients where name = 'Pool') = 0, 'hidden until taken ' || l::text;
  r := in_lead_take((l->>'id')::uuid); assert r->>'phone' = '+919000000007', 'taken';
  assert (select person_id from in_clients where name = 'Pool') = '00000000-0000-0000-0000-0000000000a1', 'mine';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000c002');
do $$ begin assert not exists (select 1 from jsonb_array_elements(in_leads()->'leads') x where x->>'name' = 'Pool'), 'gone for the others'; end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000c003');
do $$ begin assert not (in_leads()->>'allowed')::boolean, 'not on the team'; end $$;

-- hand-added clients, follow-up dates
select pg_temp.as_user('00000000-0000-0000-0000-00000000c001');
do $$ declare c jsonb; begin
  c := in_client_save('{"name":"Walk In","phone":"9000000008","source":"walk_in"}');
  assert c->>'source' = 'walk_in' and (c->>'next_follow')::date >= in_today(), 'added ' || c::text;
  c := in_client_followup(p_client => (c->>'id')::uuid, p_note => 'called');   -- the call the portal made before this change
  assert c->>'status' = 'followed_up' and (c->>'next_follow')::date between in_today() + 2 and in_today() + 3 and extract(dow from (c->>'next_follow')::date) <> 0, 'moves by itself ' || c::text;
  c := in_client_followup((c->>'id')::uuid, '', in_today() + 10); assert (c->>'next_follow')::date = in_today() + 10, 'own date wins';
  c := in_client_save(jsonb_build_object('id', c->>'id', 'status', 'continued')); assert c->>'next_follow' is null and c->>'continued_at' is not null, 'done';
  c := in_client_followup((c->>'id')::uuid); assert (select count(*) from in_client_log where client_id = (c->>'id')::uuid and status = 'continued') = 1, 'one sale';
  begin perform in_client_save('{"name":"X","source":"zzz"}'); assert false; exception when raise_exception then null; end;
end $$;

-- admin shares clients out
select pg_temp.as_user('00000000-0000-0000-0000-00000000c000');
do $$ declare ids uuid[]; begin
  select array_agg(id) into ids from in_clients where status <> 'continued';
  assert in_clients_assign(ids) = cardinality(ids), 'shared';
  assert (select max(n) - min(n) from (select count(*) n from in_clients where id = any (ids) group by person_id) x) <= 1, 'equally';
  assert in_clients_assign(ids, '00000000-0000-0000-0000-0000000000a3') = cardinality(ids), 'to one'; assert (select bool_and(person_id = '00000000-0000-0000-0000-0000000000a3') from in_clients where id = any (ids)), 'to one';
end $$;

-- sign-up on Scale: trial, demo and reseller shops left out, payment marks Paid without closing the sale
reset role;
update in_crm set share = 'turns';
insert into businesses (id, name, slug, status, is_demo) values ('00000000-0000-0000-0000-0000000bc001','Shop','crm-shop','trial',false), ('00000000-0000-0000-0000-0000000bc002','Demo','crm-demo','active',true);
insert into leads (source, business_name, contact_name, phone, status, business_id) values ('registration','Shop','Omkar','+919000000009','payment_pending','00000000-0000-0000-0000-0000000bc001'),
  ('registration','Demo','Demo','+919000000010','payment_pending','00000000-0000-0000-0000-0000000bc002');
update leads set status = 'won' where business_name = 'Shop';
do $$ declare c in_clients; begin
  select * into c from in_clients where name = 'Omkar';
  assert c.source = 'scale_signup' and c.status = 'free_trial' and c.paid_at is not null and c.next_follow = in_today(), 'sign-up ' || to_jsonb(c)::text;
  assert not exists (select 1 from in_clients where name = 'Demo'), 'no demo shops';
end $$;

-- deleting a client doesn't bring the lead back; off means off
delete from in_clients where name = 'Omkar';
update in_crm set auto_on = false;
do $$ begin perform site_lead_submit('{"name":"After","phone":"9000000011"}'); assert not exists (select 1 from in_clients where name in ('After','Omkar')), 'off'; assert in_crm_sweep(true) = 1, 'off, and only After was waiting'; end $$;
rollback;
\echo INTERN CRM TESTS PASSED
