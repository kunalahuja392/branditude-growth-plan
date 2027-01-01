-- WhatsApp rates per shop (migration 120). Rolls back.
begin;
select set_config('t.a', (select id::text from businesses where slug='level-up-gaming-af32'), false);
select set_config('t.b', (select id::text from businesses where id::text<>current_setting('t.a') and owner_id is not null order by created_at limit 1), false);
select set_config('t.ua', (select owner_id::text from businesses where id=current_setting('t.a')::uuid), false);
select set_config('t.ub', (select owner_id::text from businesses where id=current_setting('t.b')::uuid), false);
select set_config('t.pack', (select id::text from wa_credit_packs where active order by sort limit 1), false);
create temp table res(n serial, k text, v text); grant all on res to authenticated; grant usage on sequence res_n_seq to authenticated;
-- before: other shop's standard rates and a standard order
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.ub'), false);
insert into res(k,v) select 'B rates before', wa_custom_rates(current_setting('t.b')::uuid)::text;
insert into res(k,v) select 'B 1000 utility before', (o->>'amount')||' + '||(o->>'gst')||' = '||(o->>'total') from (select order_wa_credits(current_setting('t.b')::uuid, 0, 1000) o) x;
reset role;
-- staff sets A's rates (direct update stands in for the Admin login here); an owner can't
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.ua'), false);
do $$ begin perform admin_set_wa_rates(current_setting('t.a')::uuid, 0.01, 0.01); insert into res(k,v) values ('owner sets own rates','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('owner sets own rates','refused: '||sqlerrm); end $$;
do $$ begin update businesses set wa_rates='{"utility":0.01,"marketing":0.01}' where id=current_setting('t.a')::uuid; insert into res(k,v) values ('owner updates column','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('owner updates column','refused'); end $$;
reset role;
update businesses set wa_rates = '{"utility":0.1219,"marketing":0.9149,"gst":18}' where id=current_setting('t.a')::uuid;
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.ua'), false);
insert into res(k,v) select 'A rates', wa_custom_rates(current_setting('t.a')::uuid)::text;
insert into res(k,v) select 'A 1000 utility', (o->>'amount')||' + '||(o->>'gst')||' = '||(o->>'total') from (select order_wa_credits(current_setting('t.a')::uuid, 0, 1000) o) x;
insert into res(k,v) select 'A 1000 promotional', (o->>'amount')||' + '||(o->>'gst')||' = '||(o->>'total') from (select order_wa_credits(current_setting('t.a')::uuid, 1000, 0) o) x;
insert into res(k,v) select 'A 250 utility + 40 promo', (o->>'amount')||' + '||(o->>'gst')||' = '||(o->>'total') from (select order_wa_credits(current_setting('t.a')::uuid, 40, 250) o) x;
do $$ begin perform create_order(current_setting('t.a')::uuid, 'wa_credits', current_setting('t.pack')::uuid); insert into res(k,v) values ('A buys a standard pack','ALLOWED (bad)'); exception when others then insert into res(k,v) values ('A buys a standard pack','refused: '||sqlerrm); end $$;
-- A's owner asking for B's rates gets the standard ones (not a member of B)
insert into res(k,v) select 'A owner asks B rates', wa_custom_rates(current_setting('t.b')::uuid)::text;
reset role;
set role authenticated; select set_config('request.jwt.claim.sub', current_setting('t.ub'), false);
insert into res(k,v) select 'B rates after', wa_custom_rates(current_setting('t.b')::uuid)::text;
insert into res(k,v) select 'B 1000 utility after', (o->>'amount')||' + '||(o->>'gst')||' = '||(o->>'total') from (select order_wa_credits(current_setting('t.b')::uuid, 0, 1000) o) x;
insert into res(k,v) select 'B buys a standard pack', (o->>'amount')||' + '||(o->>'gst') from (select create_order(current_setting('t.b')::uuid, 'wa_credits', current_setting('t.pack')::uuid) o) x;
reset role;
select k||': '||v from res order by n;
rollback;
