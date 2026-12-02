\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
do $$ declare b uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false);
  update gc_settings set tax_percent = 0, round_to = 5, round_mode = 'nearest' where business_id = b; end $$;
set role authenticated; select pg_temp.as_user('00000000-0000-0000-0000-0000000009d2');
do $$ declare b uuid := current_setting('t.b')::uuid; bl uuid; pr uuid; prc numeric; st0 int; v jsonb; t0 numeric; it bigint; bb record; begin
  select id into bl from gc_bills where business_id = b and status in ('unpaid','partial') order by created_at desc limit 1;
  if bl is null then raise notice 'no unpaid bill to test'; return; end if;
  select subtotal, discount, tax_percent into bb from gc_bills where id = bl; t0 := bb.subtotal - bb.discount;
  select id, price, stock into pr, prc, st0 from gc_products where business_id = b and track_stock and stock >= 2 limit 1;
  v := gc_bill_item_add(bl, jsonb_build_object('product_id', pr, 'qty', 2));
  assert (select total from gc_bills where id = bl) = round((t0 + 2 * prc) * (1 + bb.tax_percent / 100) / 5) * 5, 'total up: ' || (select total from gc_bills where id = bl);
  assert (select due from gc_bills where id = bl) = (select total - paid from gc_bills where id = bl), 'due follows';
  assert (select stock from gc_products where id = pr) = st0 - 2, 'stock taken';
  v := gc_bill_item_add(bl, jsonb_build_object('name', 'Maggi', 'price', 60));
  assert jsonb_array_length(v->'calc'->'items') = 2, 'listed';
  it := (v->'calc'->'items'->0->>'id')::bigint; v := gc_bill_item_remove(it);
  assert (select stock from gc_products where id = pr) = st0, 'stock back';
  assert (select total from gc_bills where id = bl) = round((t0 + 60) * (1 + bb.tax_percent / 100) / 5) * 5, 'after remove: ' || (select total from gc_bills where id = bl);
  assert exists (select 1 from gc_bills, jsonb_array_elements(lines) l where id = bl and l->>'desc' like 'Maggi%added later%'), 'bill line';
end $$;
reset role;
\echo BILL ADD ITEMS TESTS PASSED
