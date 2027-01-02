-- Gaming part payments (migration 123). Rolls back.
begin;
create temp table res(n serial, k text, v text); grant all on res to authenticated; grant usage on sequence res_n_seq to authenticated;
select set_config('t.b', (select id::text from businesses where slug='level-up-gaming-af32'), false);
select set_config('t.owner', (select owner_id::text from businesses where id=current_setting('t.b')::uuid), false);
delete from gc_cash_days where business_id=current_setting('t.b')::uuid;
insert into gc_bills (business_id, number, lines, subtotal, total, paid, due, status, customer_name, created_at)
values (current_setting('t.b')::uuid, 'TEST-410', '[{"kind":"game","desc":"Walk-in PS5","qty":1,"amount":410}]', 410, 410, 0, 410, 'unpaid', 'Walk-in', now() - interval '2 hours') returning id \gset
select set_config('t.bill', :'id', false);
select set_config('t.before', (select coalesce(sum(amount),0)::text from gc_payments where business_id=current_setting('t.b')::uuid and created_at > now() - interval '1 day'), false);
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.owner'), false);
insert into res(k,v) select '₹120 part payment', (j->>'status')||' paid '||(j->>'paid')||' left '||(j->>'due') from (select gc_bill_part_pay(current_setting('t.bill')::uuid, 'cash', 120, 'Rahul', now() - interval '1 hour') j) x;
do $$ begin perform gc_bill_part_pay(current_setting('t.bill')::uuid, 'upi', 300); insert into res(k,v) values ('₹300 (more than left)','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('₹300 (more than left)','refused: '||sqlerrm); end $$;
do $$ begin perform gc_bill_part_pay(current_setting('t.bill')::uuid, 'upi', 10, null, now() + interval '1 hour'); insert into res(k,v) values ('time in future','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('time in future','refused: '||sqlerrm); end $$;
insert into res(k,v) select '₹90 second part', (j->>'status')||' paid '||(j->>'paid')||' left '||(j->>'due') from (select gc_bill_part_pay(current_setting('t.bill')::uuid, 'upi', 90) j) x;
-- undo the ₹90 (wrong)
insert into res(k,v) select 'undo ₹90', (j->>'status')||' paid '||(j->>'paid')||' left '||(j->>'due') from (select gc_payment_undo((select id from gc_payments where bill_id=current_setting('t.bill')::uuid and amount=90), 'entered twice') j) x;
insert into res(k,v) select 'undo record kept', amount||' '||mode||' / '||reason from gc_payment_undos where bill_id=current_setting('t.bill')::uuid;
insert into res(k,v) select 'rest ₹290', (j->>'status')||' paid '||(j->>'paid')||' left '||(j->>'due') from (select gc_bill_part_pay(current_setting('t.bill')::uuid, 'upi', 290) j) x;
do $$ begin perform gc_bill_part_pay(current_setting('t.bill')::uuid, 'cash', 1); insert into res(k,v) values ('pay a closed bill','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('pay a closed bill','refused: '||sqlerrm); end $$;
reset role;
insert into res(k,v) select 'payments counted today', (sum(amount) - current_setting('t.before')::numeric)::text||' (120 + 290 = 410, once)' from gc_payments where business_id=current_setting('t.b')::uuid and created_at > now() - interval '1 day';
-- a staff login without the settings right can't undo
insert into auth.users (id,email) values ('00000000-0000-0000-0000-0000000000c1','gstaff@example.test') on conflict do nothing;
insert into business_members (business_id,user_id,role,perms) values (current_setting('t.b')::uuid,'00000000-0000-0000-0000-0000000000c1','staff','{gaming,g_sales}') on conflict (business_id,user_id) do update set perms='{gaming,g_sales}';
set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1', false);
do $$ begin perform gc_payment_undo((select id from gc_payments where bill_id=current_setting('t.bill')::uuid limit 1), 'x'); insert into res(k,v) values ('staff undo','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('staff undo','refused: '||sqlerrm); end $$;
reset role;
select k||': '||v from res order by n;
rollback;
