-- Payment partners (migration 122). Rolls back.
begin;
create temp table res(n serial, k text, v text); grant all on res to anon, authenticated; grant usage on sequence res_n_seq to anon, authenticated;
select set_config('t.admin', (select id::text from profiles where role='super_admin' limit 1), false);
select set_config('t.b', (select id::text from businesses where slug='level-up-gaming-af32'), false);
select set_config('t.owner', (select owner_id::text from businesses where id=current_setting('t.b')::uuid), false);
select set_config('t.other', (select id::text from businesses where slug='demo-coaching-test'), false);
-- Kunal adds MOS and its (test) keys
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.admin'), false);
select set_config('t.p', admin_partner_save('{"code":"mos","name":"MY OWN SERVICES","phone":"919800000000","upi_id":"mos@upi","share_pct":35,"settle_weekday":3}')::text, false);
insert into res(k,v) select 'keys saved', admin_partner_set_keys(current_setting('t.p')::uuid, 'rzp_test_ABC123', 'sek_test_value', 'whk_test_value')::text;
insert into res(k,v) select 'preview before', partner_preview(current_setting('t.b')::uuid)::text;
reset role;
-- owner can't set or change the partner, even directly
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.owner'), false);
do $$ begin update businesses set partner_id=current_setting('t.p')::uuid where id=current_setting('t.b')::uuid; insert into res(k,v) values ('owner sets partner','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('owner sets partner','refused: '||sqlerrm); end $$;
do $$ begin perform admin_set_partner(current_setting('t.b')::uuid, current_setting('t.p')::uuid); insert into res(k,v) values ('owner uses admin_set_partner','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('owner uses admin_set_partner','refused'); end $$;
do $$ begin perform partner_rzp_keys(current_setting('t.p')::uuid); insert into res(k,v) values ('owner reads keys','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('owner reads keys','refused'); end $$;
do $$ begin perform 1 from partners; insert into res(k,v) select 'owner lists partners', count(*)::text from partners; end $$;
insert into res(k,v) select 'my_partner before', coalesce(my_partner(current_setting('t.b')::uuid)::text, 'null (direct client)');
reset role;
-- Kunal marks it as MOS's client
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.admin'), false);
select admin_set_partner(current_setting('t.b')::uuid, current_setting('t.p')::uuid, 'test');
reset role;
insert into res(k,v) select 'change logged', how||' / '||note from partner_changes where business_id=current_setting('t.b')::uuid order by id desc limit 1;
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.owner'), false);
insert into res(k,v) select 'my_partner after', my_partner(current_setting('t.b')::uuid)::text;
reset role;
-- keys only for the Razorpay function (service role = postgres here)
insert into res(k,v) select 'function reads keys', (k->>'key_id')||' / secret '||((k->>'secret') is not null)::text from (select partner_rzp_keys(current_setting('t.p')::uuid) k) x;
-- a payment: made on the partner account, confirmed only with the partner account
insert into payments (business_id, kind, description, amount, gst, total, meta) values (current_setting('t.b')::uuid, 'wa_credits', 'Test credits', 1000, 0, 1000, '{"rzp_order":"order_T1","rzp_paise":100000,"marketing":0,"utility":1000,"credits":1000}') returning id \gset
update payments set meta = meta || jsonb_build_object('rzp_account', current_setting('t.p')) where id = :'id';
do $$ begin perform razorpay_paid_acct((select id from payments where description='Test credits'), 'order_T1', 'pay_T1', 100000, 'branditude'); insert into res(k,v) values ('confirm via our account','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('confirm via our account','refused: '||sqlerrm); end $$;
select razorpay_paid_acct(:'id', 'order_T1', 'pay_T1', 100000, current_setting('t.p'));
insert into res(k,v) select 'confirmed', status||' / account '||pay_account||' / partner stamped '||(partner_id is not null)::text from payments where id=:'id';
-- a UPI payment confirmed by the team for the MOS client
insert into payments (business_id, kind, description, amount, gst, total, meta) values (current_setting('t.b')::uuid, 'wa_credits', 'Test renewal UPI', 2000, 0, 2000, '{"marketing":0,"utility":500,"credits":500}') returning id as id2 \gset
update payments set status='confirmed', confirmed_at=now() where id=:'id2';
insert into res(k,v) select 'UPI renewal', pay_account from payments where id=:'id2';
select partner_refund(:'id', 200, current_setting('t.p'));
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.admin'), false);
insert into res(k,v) select 'ledger '||product, amount||' refund '||refund_amount||' MOS '||partner_share||' BGP '||branditude_share||' via '||pay_account from partner_ledger where client is not null and product like 'Test%';
insert into res(k,v) select 'dues', partner_dues(current_setting('t.p')::uuid)::text;
reset role;
-- another shop: nothing changes
insert into res(k,v) select 'other shop partner', coalesce(partner_id::text,'none') from businesses where id=current_setting('t.other')::uuid;
-- new account from the MOS link
insert into auth.users (id,email) values ('00000000-0000-0000-0000-00000000a0a0','newmos@example.test');
set local app.partner_change = '';
insert into businesses (name, slug, owner_id, status) values ('New MOS Client','new-mos-client-t','00000000-0000-0000-0000-00000000a0a0','pending_payment');
set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000a0a0', false);
insert into res(k,v) select 'claim from link', partner_claim('mos')::text;
insert into res(k,v) select 'claim again (already set)', partner_claim('mos')::text;
reset role;
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.owner'), false);
insert into res(k,v) select 'old paid account claims', partner_claim('mos')::text;
reset role;
select k||': '||v from res order by n;
rollback;
