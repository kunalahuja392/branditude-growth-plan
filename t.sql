do $$ declare b uuid; s2 uuid; ps uuid; sid uuid; r text := ''; c jsonb; begin
 select id into b from public.businesses where name ilike 'gaming loft';
 select id into s2 from public.gc_stations where business_id = b and name = 'S2';
 select id into ps from public.gc_stations where business_id = b and type = 'PS5' order by name limit 1;
 insert into public.gc_sessions(business_id, station_id, start_at, end_at, status, customer_name, players, game) values (b, s2, '2026-12-18 18:30+05:30', '2026-12-18 19:30+05:30', 'billing', 'T', 1, 'Winter offer') returning id into sid;
 insert into public.gc_intervals(session_id, start_at, end_at) values (sid, '2026-12-18 18:30+05:30', '2026-12-18 19:30+05:30');
 c := public.gc_calc(sid); r := r || 'WO 6:30-7:30pm amt=' || (c->>'amount') || ' by=' || (c->'by_rule')::text;
 update public.gc_intervals set start_at = '2026-12-18 17:00+05:30', end_at = '2026-12-18 18:00+05:30' where session_id = sid;
 update public.gc_sessions set start_at = '2026-12-18 17:00+05:30', end_at = '2026-12-18 18:00+05:30' where id = sid;
 c := public.gc_calc(sid); r := r || ' || WO 5-6pm amt=' || (c->>'amount');
 update public.gc_intervals set start_at = '2026-12-18 18:30+05:30', end_at = '2026-12-18 19:30+05:30' where session_id = sid;
 update public.gc_sessions set start_at = '2026-12-18 18:30+05:30', end_at = '2026-12-18 19:30+05:30', game = null where id = sid;
 c := public.gc_calc(sid); r := r || ' || NORMAL 6:30-7:30 amt=' || (c->>'amount') || ' by=' || (c->'by_rule')::text;
 insert into public.gc_sessions(business_id, station_id, start_at, end_at, status, customer_name, players, booked_minutes) values (b, ps, '2026-12-18 23:51+05:30', '2026-12-18 23:52+05:30', 'billing', 'T', 1, 30) returning id into sid;
 insert into public.gc_intervals(session_id, start_at, end_at) values (sid, '2026-12-18 23:51+05:30', '2026-12-18 23:52+05:30');
 c := public.gc_calc(sid); r := r || ' || PS30 amt=' || (c->>'amount') || ' charged=' || (c->>'charged_minutes') || ' flat=' || coalesce(c->>'flat_label', '-');
 update public.gc_sessions set bill_mode = 'played' where id = sid; c := public.gc_calc(sid); r := r || ' || PS30 played amt=' || (c->>'amount');
 raise exception 'RES %', r;
end $$;
