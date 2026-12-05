-- Accounts upgrade: automatic sales from gaming / POS bills, open dues, recurring entries, cash count.
-- Uses the Level Up Gaming test business (owner ...9d1). Run after test_gaming.sql.
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
create function pg_temp.bal(b uuid, k text) returns numeric language sql as $$
  select coalesce(sum(l.dr) - sum(l.cr), 0) from acc_lines l where l.business_id = b and l.head_id = (select id from acc_heads where business_id = b and system_key = k) $$;
grant execute on function pg_temp.bal(uuid, text) to authenticated;

do $$ declare b uuid; d date := current_date - 3; x uuid; begin
  select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update businesses set addon_modules = array(select distinct unnest(coalesce(addon_modules,'{}') || '{accounting,menu}')), status = 'active', subscription_ends = current_date + 30 where id = b;
  delete from acc_vouchers where business_id = b; delete from acc_settings where business_id = b; delete from acc_recurring where business_id = b; delete from acc_cash_counts where business_id = b;
  delete from gc_payments where business_id = b; delete from gc_bills where business_id = b; delete from gc_expenses where business_id = b; delete from pos_bills where business_id = b;
  -- day d: bill A 1180 paid 1000 cash + 180 UPI; bill B 500 unpaid; bill C 300 paid cash then voided
  insert into gc_bills (business_id, number, subtotal, total, paid, due, status, customer_name, customer_phone, created_at) values (b, 'T-A', 1180, 1180, 1180, 0, 'paid', 'Amit', '919876500001', d + time '15:00' - interval '5:30') returning id into x;
  insert into gc_payments (business_id, bill_id, mode, amount, created_at) values (b, x, 'cash', 1000, d + time '15:00' - interval '5:30'), (b, x, 'upi', 180, d + time '15:01' - interval '5:30');
  insert into gc_bills (business_id, number, subtotal, total, paid, due, status, customer_name, customer_phone, created_at) values (b, 'T-B', 500, 500, 0, 500, 'unpaid', 'Ravi', '919876500002', d + time '18:00' - interval '5:30');
  insert into gc_bills (business_id, number, subtotal, total, paid, due, status, created_at) values (b, 'T-C', 300, 300, 300, 0, 'void', d + time '19:00' - interval '5:30') returning id into x;
  insert into gc_payments (business_id, bill_id, mode, amount, created_at) values (b, x, 'cash', 300, d + time '19:00' - interval '5:30');
  -- gaming day sheet: rent 200 from cash, 500 cash to bank
  insert into gc_expenses (business_id, day, kind, category, note, amount, paid_from) values (b, d, 'expense', 'Rent', 'shop', 200, 'cash'), (b, d, 'to_bank', 'Other', '', 500, 'cash');
  -- POS: bill 2 days ago, 1050 incl 50 tax, half card now, rest unpaid
  insert into pos_bills (business_id, bill_no, subtotal, tax_rate, tax, total, paid, due, payments, status, customer_name, created_at)
  values (b, 1, 1000, 5, 50, 1050, 600, 450, jsonb_build_array(jsonb_build_object('mode','card','amount',600,'at', (current_date - 2) + time '13:00' - interval '5:30')), 'partial', 'Table 4', (current_date - 2) + time '12:00' - interval '5:30');
end $$;

set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; r jsonb; v record; begin
  r := acc_settings_save(b, jsonb_build_object('sources', jsonb_build_array('gaming','pos'), 'gst_rate', 18, 'sync_from', current_date - 30));
  assert (r->>'entries')::int >= 6, 'entries made: ' || r::text;
  -- sales: gaming 1680 (A+B, C void) incl 18% GST; POS 1050 incl 50 tax
  assert (select sum(total) from acc_vouchers where business_id = b and source = 'gaming' and entry = 'income') = 1680, 'gaming sales 1680';
  select * into v from acc_vouchers where business_id = b and source = 'gaming' and entry = 'income';
  assert v.gst = 256.27 and v.taxable = 1423.73, 'gaming GST split ' || v.gst || '/' || v.taxable;
  assert (select gst from acc_vouchers where business_id = b and source = 'pos' and entry = 'income') = 50, 'pos tax from bill';
  -- money: cash = 1000 - 200 - 500 = 300 ; bank = 180 UPI + 600 card + 500 deposit = 1280 ; owed = 500 (Ravi) + 450 (POS)
  assert pg_temp.bal(b, 'cash') = 300, 'cash ' || pg_temp.bal(b, 'cash');
  assert pg_temp.bal(b, 'bank') = 1280, 'bank ' || pg_temp.bal(b, 'bank');
  assert pg_temp.bal(b, 'debtors') = 950, 'debtors ' || pg_temp.bal(b, 'debtors');
  assert (select sum(dr) - sum(cr) from acc_lines where business_id = b) = 0, 'books balance';
  assert exists (select 1 from acc_vouchers av join acc_heads h on h.id = av.head_id where av.business_id = b and av.source = 'gaming' and h.name = 'Rent' and av.total = 200), 'rent mapped to Rent';
  -- open dues lists Ravi and the POS table
  r := acc_open_bills(b);
  assert jsonb_array_length(r) = 2 and (select sum((x->>'due')::numeric) from jsonb_array_elements(r) x) = 950, 'open bills ' || r::text;
  -- re-running changes nothing
  r := acc_sync(b, current_date - 30, current_date);
  assert pg_temp.bal(b, 'debtors') = 950 and (select count(*) from acc_vouchers where business_id = b and source in ('gaming','pos')) = (r->>'entries')::int, 'idempotent';
  -- automatic entries can't be deleted or edited by hand
  begin perform acc_delete(b, (select id from acc_vouchers where business_id = b and source = 'gaming' limit 1)); assert false, 'should block';
  exception when others then assert sqlerrm like 'This entry comes from your bills%', sqlerrm; end;
end $$;

-- Ravi's bill gets voided: next sync drops it from sales and dues
reset role;
update gc_bills set status = 'void', due = 0 where number = 'T-B' and business_id = current_setting('t.b')::uuid;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; r jsonb; n int; rid uuid; begin
  perform acc_sync(b, current_date - 30, current_date);
  assert (select sum(total) from acc_vouchers where business_id = b and source = 'gaming' and entry = 'income') = 1180, 'void removed from sales';
  assert pg_temp.bal(b, 'debtors') = 450, 'debtors now only POS ' || pg_temp.bal(b, 'debtors');

  -- recurring rent ₹11,800 incl 18% on the 5th, started 3 months ago
  rid := acc_recurring_save(b, jsonb_build_object('name', 'Shop rent', 'entry', 'expense', 'head_id', (select id from acc_heads where business_id = b and name = 'Rent'),
           'money_id', (select id from acc_heads where business_id = b and system_key = 'bank'), 'amount', 11800, 'gst_rate', 18, 'party', 'Landlord', 'day', 5,
           'starts', (date_trunc('month', current_date) - interval '3 months')::date));
  n := (select count(*) from acc_vouchers where business_id = b and source = 'recurring');
  assert n = case when extract(day from current_date) >= 5 then 4 else 3 end, 'months posted ' || n;
  assert (select bool_and(total = 11800 and gst = 1800 and extract(day from vdate) = 5) from acc_vouchers where business_id = b and source = 'recurring'), 'amount, GST and day';
  -- delete one month: it stays deleted
  perform acc_delete(b, (select id from acc_vouchers where business_id = b and source = 'recurring' order by vdate limit 1));
  perform acc_auto(b);
  assert (select count(*) from acc_vouchers where business_id = b and source = 'recurring') = n - 1, 'deleted month not re-posted';

  -- cash count: expected 300, counted 250 → ₹50 short posted, cash now 250
  r := acc_cash_count(b, (select id from acc_heads where business_id = b and system_key = 'cash'), current_date, 250, 'till short');
  assert (r->>'expected')::numeric = 300 and (r->>'diff')::numeric = -50, 'count ' || r::text;
  assert pg_temp.bal(b, 'cash') = 250, 'cash after count';
  -- counting again the same day replaces, not doubles
  r := acc_cash_count(b, (select id from acc_heads where business_id = b and system_key = 'cash'), current_date, 310, '');
  assert (r->>'diff')::numeric = 10 and pg_temp.bal(b, 'cash') = 310, 'recount ' || r::text;
  assert (select sum(dr) - sum(cr) from acc_lines where business_id = b) = 0, 'books still balance';

  -- manual supplier bill on credit with due date + phone
  perform acc_post(b, jsonb_build_object('entry', 'expense', 'date', current_date - 10, 'head_id', (select id from acc_heads where business_id = b and system_key = 'purchases'),
    'money_id', (select id from acc_heads where business_id = b and system_key = 'creditors'), 'amount', 2000, 'party', 'Pepsi distributor', 'party_phone', '+91 98765-43210', 'due_date', current_date - 1));
  assert exists (select 1 from acc_vouchers where business_id = b and party = 'Pepsi distributor' and due_date = current_date - 1 and party_phone = '919876543210'), 'due date + phone saved';

  -- switching POS off removes its automatic entries
  perform acc_settings_save(b, jsonb_build_object('sources', jsonb_build_array('gaming'), 'gst_rate', 18));
  assert not exists (select 1 from acc_vouchers where business_id = b and source = 'pos'), 'pos entries removed';
  assert (select sum(dr) - sum(cr) from acc_lines where business_id = b) = 0, 'balanced after switch';
end $$;

-- someone without accounts can't run it
select pg_temp.as_user('00000000-0000-0000-0000-00000000dead');
do $$ begin perform acc_open_bills(current_setting('t.b')::uuid); assert false, 'stranger blocked'; exception when others then assert sqlerrm like '%access to accounts%', sqlerrm; end $$;
do $$ begin assert (acc_auto(current_setting('t.b')::uuid)) = '{}'::jsonb, 'stranger auto does nothing'; end $$;
reset role;
-- nightly job runs for everyone without error
do $$ begin assert acc_auto_all() >= 1, 'nightly ran'; end $$;
\echo ACCOUNTS AUTO TESTS PASSED
