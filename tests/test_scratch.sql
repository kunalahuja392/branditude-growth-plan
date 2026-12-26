-- Scratch cards: off by default, server-side prize draw on visit, reveal by card token, single use, points prizes credited once.
-- Uses the Level Up Gaming test business (owner ...9d1). Run after test_gaming.sql:  psql -d bgp -f tests/test_scratch.sql
\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update businesses set addon_modules = array(select distinct unnest(coalesce(addon_modules,'{}') || '{loyalty}')), status = 'active', subscription_ends = current_date + 30 where id = b;
  delete from customers where business_id = b and phone in ('919822200001');
  delete from scratch_prizes where business_id = b;
  update loyalty_programs set scratch_enabled = false where business_id = b; end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
do $$ declare b uuid := current_setting('t.b')::uuid; r jsonb; c uuid; s uuid; tok text; x jsonb; n int; begin
  -- Off by default: a visit makes no scratch card
  r := log_visit(b, '9822200001', 'Scratch Sam', 500, null); c := (r->>'customer_id')::uuid;
  assert (select count(*) from scratch_cards where customer_id = c) = 0, 'no card while off';
  -- Can't switch on without a prize
  begin perform save_scratch(b, '{"scratch_enabled":true,"prizes":[]}'); assert false, 'should fail';
  exception when others then assert sqlerrm like 'Add at least one prize%', sqlerrm; end;
  -- On, every 2nd visit, min bill 300, one prize only (so the draw is known)
  perform save_scratch(b, '{"scratch_enabled":true,"scratch_every":2,"scratch_min_bill":300,"scratch_days":10,"prizes":[{"type":"percent","value":15,"weight":5}]}');
  assert (select count(*) from scratch_prizes where business_id = b) = 1, 'one prize';
  r := log_visit(b, '9822200001', '', 200, null);   -- visit 2 but bill < 300: no card
  assert (select count(*) from scratch_cards where customer_id = c) = 0, 'min bill respected';
  r := log_visit(b, '9822200001', '', 400, null);   -- visit 3: not every 2nd
  assert (select count(*) from scratch_cards where customer_id = c) = 0, 'every N respected';
  r := log_visit(b, '9822200001', '', 400, null);   -- visit 4: card
  select id into s from scratch_cards where customer_id = c;
  assert s is not null, 'card made on visit 4';
  assert (select label = '15% off' and expires_at = current_date + 10 and scratched_at is null from scratch_cards where id = s), 'snapshot + expiry';
  -- Customer page hides the prize until scratched
  select card_token into tok from customers where id = c;
  x := public_card(tok);
  assert jsonb_array_length(x->'scratch') = 1 and (x->'scratch'->0->>'label') is null, 'hidden prize: ' || (x->'scratch')::text;
  -- Staff use it once; a second use fails
  x := scratch_use(b, s); assert x->>'label' = '15% off', 'used';
  begin perform scratch_use(b, s); assert false, 'should fail'; exception when others then assert sqlerrm like '%already been used%', sqlerrm; end;
  -- Points prize: credited once on reveal
  perform save_scratch(b, '{"prizes":[{"type":"points","value":25,"weight":1}]}');
  r := log_visit(b, '9822200001', '', 400, null); r := log_visit(b, '9822200001', '', 400, null);   -- visit 6: card
  select id into s from scratch_cards where customer_id = c and type = 'points';
  n := (select points from customers where id = c);
  reset role; set role anon;
  x := scratch_reveal(tok, s); x := scratch_reveal(tok, s);
  reset role; set role authenticated;
  assert (select points from customers where id = c) = n + 25, 'points once';
  assert (select used_at is not null from scratch_cards where id = s), 'points prize marked used';
  -- Wrong token can't reveal
  reset role; set role anon;
  begin perform scratch_reveal('wrong-token-wrong-token', s); assert false, 'should fail'; exception when others then assert sqlerrm like '%not found%', sqlerrm; end;
  reset role; set role authenticated;
  -- Anyone else can't write or read prizes of this business
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000000aa');
  begin perform save_scratch(b, '{"scratch_enabled":false}'); assert false, 'should fail'; exception when others then assert sqlerrm like 'Not allowed%', sqlerrm; end;
  assert (select count(*) from scratch_prizes where business_id = b) = 0, 'RLS hides prizes';
  perform pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');
  perform save_scratch(b, '{"scratch_enabled":false}');
  -- Give a card from the Loyalty page: new customer, cards-on-request starts the card; same mobile again finds the same customer
  update loyalty_programs set card_optin = true, card_days = 45 where business_id = b;
  x := give_card(b, 'Card Cara', '9822200009', null);
  assert (select card_started = (now() at time zone 'Asia/Kolkata')::date and card_expires = card_started + 45 from customers where id = (x->>'id')::uuid), 'card started';
  assert length(x->>'token') >= 16, 'token returned';
  assert (give_card(b, 'Other name', '919822200009', null)->>'id') = x->>'id', 'same customer';
  begin perform give_card(b, 'Bad', '12345', null); assert false, 'should fail'; exception when others then assert sqlerrm like '%valid mobile%', sqlerrm; end;
  update loyalty_programs set card_optin = false, card_days = 0 where business_id = b;
  delete from customers where business_id = b and phone = '919822200009';
  raise notice 'scratch tests passed';
end $$;
