-- run after tests/test_food.sql (uses its "Spice Hub Test" restaurant, owner f001, customer f002)
\set ON_ERROR_STOP 1
select set_config('t.biz', (select id::text from businesses where name = 'Spice Hub Test'), false);
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f001', false);
do $$ declare b uuid := current_setting('t.biz')::uuid; begin
  perform fd_partner_save(b, 'borzo');
  assert (select partner_pick from fd_settings where business_id = b) = 'borzo';
  begin perform fd_partner_save(b, 'porter'); raise exception 'porter should be refused'; exception when check_violation then null; end;
  perform fd_keys_save(b, 'shadowfax', 'CLI123', 'tok', 'prod');
  assert (fd_settings_get(b)->'keys'->'shadowfax'->>'set') = 'true';
  perform fd_keys_save(b, 'shadowfax', 'CLI123', '', 'prod');
  assert (fd_settings_get(b)->'keys'->'shadowfax') is null;
  perform fd_partner_save(b, 'auto');
end $$;
-- a customer can't change it
set role authenticated; select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000f002', false);
do $$ begin perform fd_partner_save(current_setting('t.biz')::uuid, 'borzo'); raise exception 'customer changed partner'; exception when others then if sqlerrm = 'customer changed partner' then raise; end if; end $$;
-- the function's writer: delivery_partner stored, partner delivered → order delivered
reset role;
do $$ declare o uuid; begin
  select id into o from orders where business_id = current_setting('t.biz')::uuid and source = 'online' limit 1;
  update orders set status = 'ready' where id = o;
  perform fd_update_delivery(o, '{"delivery_partner":"borzo","porter_order":"77","porter_status":"active"}');
  assert (select delivery_partner || porter_order from orders where id = o) = 'borzo77';
  perform fd_update_delivery(o, '{"status":"delivered","porter_status":"completed"}');
  assert (select status from orders where id = o) = 'delivered';
  raise notice 'PARTNER TESTS PASSED';
end $$;
