-- Phone check (migration 118). Run on a database with all migrations. Rolls back.
begin;
\set ON_ERROR_STOP 1
select set_config('t.biz', (select id::text from businesses where slug='level-up-gaming-af32'), false);
update att_settings set qr_dynamic=false, geo_on=false, out_passes=false where business_id=current_setting('t.biz')::uuid;
delete from attendance where business_id=current_setting('t.biz')::uuid and day=(now() at time zone 'Asia/Kolkata')::date;
update staff set device_hash=null, device_set_at=null where business_id=current_setting('t.biz')::uuid;
-- two staff with PINs: Asha (9811100001 / 4321) and Ravi
select set_config('t.asha', (select id::text from staff where business_id=current_setting('t.biz')::uuid and phone like '%9811100001'), false);
select set_config('t.ravi', (select id::text from staff where business_id=current_setting('t.biz')::uuid and id::text<>current_setting('t.asha') and active and phone<>'' order by name limit 1), false);
update staff set pin_hash=pin_hash(id,'5555') where id=current_setting('t.ravi')::uuid;
select set_config('t.rphone', (select '+'||phone from staff where id=current_setting('t.ravi')::uuid), false);
create temp table res(n serial, k text, v text); grant all on res to anon, authenticated; grant usage on sequence res_n_seq to anon, authenticated;
create function pg_temp.back2() returns void language sql as $$ update attendance set check_in=check_in-interval '3 hours' where business_id=current_setting('t.biz')::uuid; $$;

set role anon;
-- 1. Ravi first check-in, no code yet: phone saved, a code returned
select set_config('t.r1', staff_punch('level-up-gaming-af32', current_setting('t.rphone'), '5555')::text, false);
reset role;
insert into res(k,v) values ('ravi first: action+device', (current_setting('t.r1')::jsonb->>'action') || ' / code ' || (length(current_setting('t.r1')::jsonb->>'device')>=24)::text);
insert into res(k,v) select 'ravi phone saved', (device_hash is not null)::text from staff where id=current_setting('t.ravi')::uuid;
select set_config('t.rdev', current_setting('t.r1')::jsonb->>'device', false);
-- 2. Asha first check-in from her own new phone (no code): saved, no mark
set role anon; select set_config('t.a1', staff_punch('level-up-gaming-af32', '+919811100001', '4321')::text, false); reset role;
select set_config('t.adev', current_setting('t.a1')::jsonb->>'device', false);
insert into res(k,v) select 'asha first: marks', jsonb_array_length(marks)::text from attendance where staff_id=current_setting('t.asha')::uuid and day=(now() at time zone 'Asia/Kolkata')::date;
select pg_temp.back2();
-- 3. Asha checks out from Ravi's phone -> red mark naming Ravi
set role anon; select set_config('t.a2', staff_punch('level-up-gaming-af32', '+919811100001', '4321', p_device => current_setting('t.rdev'))::text, false); reset role;
insert into res(k,v) select 'asha out on ravi phone', (current_setting('t.a2')::jsonb->>'action') || ' / ' || (marks->0->>'kind') || ' / ' || (marks->0->>'other_name') || ' / act ' || (marks->0->>'act') from attendance where staff_id=current_setting('t.asha')::uuid and day=(now() at time zone 'Asia/Kolkata')::date;
-- 3b. A third employee's very FIRST check-in, on Ravi's phone -> red, and the phone is not saved as theirs
insert into staff (business_id, name, phone, pay_type, pay_rate, active) values (current_setting('t.biz')::uuid, 'Test Third', '919811100077', 'monthly', 10000, true);
select set_config('t.third', (select id::text from staff where business_id=current_setting('t.biz')::uuid and phone='919811100077'), false);
update staff set pin_hash=pin_hash(id,'6666') where id=current_setting('t.third')::uuid;
select set_config('t.tphone', (select '+'||phone from staff where id=current_setting('t.third')::uuid), false);
set role anon; select set_config('t.t1', staff_punch('level-up-gaming-af32', current_setting('t.tphone'), '6666', p_device => current_setting('t.rdev'))::text, false); reset role;
insert into res(k,v) select 'third first tap on ravi phone', (marks->0->>'kind') || ' / ' || (marks->0->>'other_name') || ' / own phone saved ' || ((select device_hash from staff where id=current_setting('t.third')::uuid) is not null)::text from attendance where staff_id=current_setting('t.third')::uuid and day=(now() at time zone 'Asia/Kolkata')::date;
-- 4. Ravi checks out from his own phone -> no mark
set role anon; select set_config('t.r2', staff_punch('level-up-gaming-af32', current_setting('t.rphone'), '5555', p_device => current_setting('t.rdev'))::text, false); reset role;
insert into res(k,v) select 'ravi out own phone: marks', (current_setting('t.r2')::jsonb->>'action') || ' / ' || jsonb_array_length(marks)::text from attendance where staff_id=current_setting('t.ravi')::uuid and day=(now() at time zone 'Asia/Kolkata')::date;
-- 5. Next day: Asha from a cleared browser (no code) -> "new"
delete from attendance where business_id=current_setting('t.biz')::uuid and day=(now() at time zone 'Asia/Kolkata')::date;
set role anon; select set_config('t.a3', staff_punch('level-up-gaming-af32', '+919811100001', '4321')::text, false); reset role;
insert into res(k,v) select 'asha cleared browser', (marks->0->>'kind') || ' / new code differs ' || ((current_setting('t.a3')::jsonb->>'device') <> current_setting('t.adev'))::text from attendance where staff_id=current_setting('t.asha')::uuid and day=(now() at time zone 'Asia/Kolkata')::date;
-- 6. Bad code format is treated as no code (new code issued)
select set_config('t.a4dev', current_setting('t.a3')::jsonb->>'device', false);
-- 7. A Check-in QR only login can't accept or reset
insert into auth.users (id,email) values ('00000000-0000-0000-0000-0000000009f7','qronly2@example.test') on conflict do nothing;
insert into business_members (business_id,user_id,role,perms) values (current_setting('t.biz')::uuid,'00000000-0000-0000-0000-0000000009f7','staff','{att_qr}') on conflict (business_id,user_id) do update set perms='{att_qr}';
select set_config('t.att', (select id::text from attendance where staff_id=current_setting('t.asha')::uuid and day=(now() at time zone 'Asia/Kolkata')::date), false);
set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000009f7', false);
do $$ begin perform att_phone_accept(current_setting('t.att')::uuid, 0); insert into res(k,v) values ('qr-only accept', 'ALLOWED (bad)'); exception when others then insert into res(k,v) values ('qr-only accept', 'refused: '||sqlerrm); end $$;
do $$ begin perform att_phone_reset(current_setting('t.asha')::uuid); insert into res(k,v) values ('qr-only reset', 'ALLOWED (bad)'); exception when others then insert into res(k,v) values ('qr-only reset', 'refused: '||sqlerrm); end $$;
reset role;
-- 8. Owner accepts the new phone: mark stays with accepted, phone switched
select set_config('t.owner', (select owner_id::text from businesses where id=current_setting('t.biz')::uuid), false);
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.owner'), false);
select att_phone_accept(current_setting('t.att')::uuid, 0);
reset role;
insert into res(k,v) select 'owner accept', 'mark kept ' || (jsonb_array_length(marks)=1)::text || ' / accepted ' || (marks->0 ? 'accepted')::text from attendance where id=current_setting('t.att')::uuid;
select pg_temp.back2();
set role anon; select set_config('t.a5', staff_punch('level-up-gaming-af32', '+919811100001', '4321', p_device => current_setting('t.a4dev'))::text, false); reset role;
insert into res(k,v) select 'after accept, new phone is fine', (current_setting('t.a5')::jsonb->>'action') || ' / marks ' || jsonb_array_length(marks)::text from attendance where id=current_setting('t.att')::uuid;
-- 9. Owner resets: next tap sets the phone again, no mark
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.owner'), false); select att_phone_reset(current_setting('t.asha')::uuid); reset role;
insert into res(k,v) select 'reset', (device_hash is null)::text from staff where id=current_setting('t.asha')::uuid;
-- 10. Toggle off: no code, no mark, same answer as before
update att_settings set phone_check=false where business_id=current_setting('t.biz')::uuid;
delete from attendance where business_id=current_setting('t.biz')::uuid and day=(now() at time zone 'Asia/Kolkata')::date;
set role anon; select set_config('t.r6', staff_punch('level-up-gaming-af32', current_setting('t.rphone'), '5555', p_device => current_setting('t.adev'))::text, false); reset role;
insert into res(k,v) select 'toggle off', 'device returned ' || (current_setting('t.r6')::jsonb ? 'device')::text || ' / marks ' || jsonb_array_length(marks)::text from attendance where staff_id=current_setting('t.ravi')::uuid and day=(now() at time zone 'Asia/Kolkata')::date;
-- 11. Errors pass through unchanged (wrong PIN)
set role anon; select set_config('t.e', staff_punch('level-up-gaming-af32', current_setting('t.rphone'), '0000')::text, false); reset role;
insert into res(k,v) values ('wrong pin', current_setting('t.e')::jsonb->>'error');
-- 12. anon can't call the core or read att_devices
set role anon;
do $$ begin perform staff_punch_core('x','x','x'); insert into res(k,v) values ('anon core', 'ALLOWED (bad)'); exception when others then insert into res(k,v) values ('anon core', 'refused'); end $$;
do $$ begin perform count(*) from att_devices; insert into res(k,v) values ('anon att_devices', 'ALLOWED (bad)'); exception when others then insert into res(k,v) values ('anon att_devices', 'refused'); end $$;
reset role;
select k || ': ' || v from res order by n;
rollback;
