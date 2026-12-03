\set ON_ERROR_STOP 1
\set QUIET 1
create function pg_temp.as_user(u text) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', coalesce(u,''), false); end $$;
grant execute on function pg_temp.as_user(text) to anon, authenticated;
-- fingerprint of every club table, to compare before and after a restore
create function pg_temp.fp(b uuid) returns text language plpgsql security definer as $$
declare t text; acc text := ''; h text; begin
  foreach t in array public.gc_backup_tables() loop
    if to_regclass('public.' || t) is null or t = 'gc_wa_log' then continue; end if;
    if t in ('gc_intervals','gc_lp_segments') then execute format('select md5(coalesce(string_agg(to_jsonb(x)::text, ''|'' order by x.id::text), '''')) from public.%I x where session_id in (select id from public.gc_sessions where business_id = $1)', t) into h using b;
    else execute format('select md5(coalesce(string_agg(to_jsonb(x)::text, ''|'' order by x::text), '''')) from public.%I x where business_id = $1', t) into h using b; end if;
    acc := acc || t || ':' || h || ' ';
  end loop; return acc; end $$;
grant execute on function pg_temp.fp(uuid) to authenticated;
create function pg_temp.mess(b uuid) returns void language sql security definer as $$
  delete from public.gc_bills where business_id = b and id in (select id from public.gc_bills where business_id = b limit 1);
  update public.gc_products set stock = stock + 99 where business_id = b;
  update public.gc_settings set bill_seq = bill_seq + 50 where business_id = b;
  delete from public.gc_stations where business_id = b and id not in (select station_id from public.gc_sessions) and id not in (select station_id from public.gc_bookings where station_id is not null);
$$;
grant execute on function pg_temp.mess(uuid) to authenticated;
do $$ declare b uuid; begin select id into b from businesses where slug like 'level-up-gaming%'; perform set_config('t.b', b::text, false); end $$;
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000009d1');   -- owner
do $$ declare b uuid := current_setting('t.b')::uuid; d jsonb; f0 text; ok boolean := false; begin
  d := gc_backup(b);
  assert d->>'format' = 'branditude-gaming-backup' and (d->>'rows')::int > 10, 'backup built: ' || (d->>'rows');
  perform set_config('t.d', d::text, false); perform set_config('t.f0', pg_temp.fp(b), false);
  perform gc_backup_save(b, false);
  assert jsonb_array_length(gc_backup_list(b)) >= 1, 'saved copy listed';
  begin perform gc_restore(b, d, 'RESTORE'); exception when others then ok := true; end;
  assert ok, 'owner cannot restore';
  perform pg_temp.mess(b);
  assert pg_temp.fp(b) <> current_setting('t.f0'), 'data changed';
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');   -- Branditude admin
do $$ declare b uuid := current_setting('t.b')::uuid; r jsonb; begin
  r := gc_restore(b, current_setting('t.d')::jsonb, 'RESTORE');
  assert pg_temp.fp(b) = current_setting('t.f0'), 'restored exactly: ' || pg_temp.fp(b) || ' vs ' || current_setting('t.f0');
  assert exists (select 1 from jsonb_array_elements(gc_backup_list(b)) x where x->>'kind' = 'before_restore'), 'undo copy kept';
  -- and the app still works after a restore: next bill number continues, new ids don't clash
  perform gc_item_add((select id from gc_sessions where business_id = b order by created_at desc limit 1), '{"name":"Tea","price":10}'::jsonb);
end $$;
reset role;
\echo BACKUP RESTORE TESTS PASSED
