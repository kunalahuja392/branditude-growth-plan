-- Offers can be limited to days of the week (1 = Monday … 7 = Sunday): Gaming Loft winter offer Monday to Saturday only.
update public.gc_stations st set games = (select jsonb_agg(case when g->>'name' = 'Winter offer' then g || '{"days":[1,2,3,4,5,6]}'::jsonb else g end) from jsonb_array_elements(st.games) g)
where st.business_id in (select id from public.businesses where name ilike 'gaming loft') and jsonb_array_length(coalesce(st.games, '[]')) > 0;

create or replace function public.gc_start(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st public.gc_stations; lp text[]; v uuid; c uuid; bk public.gc_bookings; t0 timestamptz := now(); gm text := nullif(trim(coalesce(p->>'game', '')), '');
begin
  perform public.gc_guard(p_business);
  select * into st from public.gc_stations where id = (p->>'station_id')::uuid and business_id = p_business and active;
  if not found then raise exception 'Station not found'; end if;
  if exists (select 1 from public.gc_sessions where station_id = st.id and status in ('running','paused','billing')) then raise exception '% is already in use', st.name; end if;
  if gm is not null and not exists (select 1 from jsonb_array_elements(coalesce(st.games, '[]')) g where g->>'name' = gm) then raise exception 'That game is not set up on %', st.name; end if;
  -- offers with set hours (e.g. winter offer 10:30 am to 7 pm) can't be started outside them
  if gm is not null and exists (select 1 from jsonb_array_elements(coalesce(st.games, '[]')) g where g->>'name' = gm and g ? 'days'
       and not (g->'days' @> to_jsonb(extract(isodow from now() at time zone 'Asia/Kolkata')::int))) then
    raise exception '% isn''t available today', gm;
  end if;
  if gm is not null and exists (select 1 from jsonb_array_elements(coalesce(st.games, '[]')) g where g->>'name' = gm and (g ? 'from' or g ? 'until')
       and not ((now() at time zone 'Asia/Kolkata')::time >= coalesce(g->>'from', '00:00')::time and (now() at time zone 'Asia/Kolkata')::time < coalesce(g->>'until', '23:59:59')::time)) then
    raise exception '% is only from % to %', gm,
      (select to_char(coalesce(g->>'from', '00:00')::time, 'FMHH12:MI am') from jsonb_array_elements(st.games) g where g->>'name' = gm limit 1),
      (select to_char(coalesce(g->>'until', '23:59')::time, 'FMHH12:MI am') from jsonb_array_elements(st.games) g where g->>'name' = gm limit 1);
  end if;
  if coalesce((p->>'is_lp')::boolean, false) then
    lp := array(select trim(x) from jsonb_array_elements_text(coalesce(p->'lp_players', '[]')) x where trim(x) <> '');
    if cardinality(lp) < 2 then raise exception 'An LP match needs at least 2 player names'; end if;
    if (select count(distinct lower(x)) from unnest(lp) x) <> cardinality(lp) then raise exception 'Player names must be different'; end if;
  else lp := '{}'; end if;
  -- start from the booked time when the customer came late (staff choose this)
  if coalesce(p->>'start_from', '') = 'booking' and nullif(p->>'booking_id', '') is not null then
    select * into bk from public.gc_bookings where id = (p->>'booking_id')::uuid and business_id = p_business;
    if found and bk.start_at < now() then
      if bk.start_at < now() - interval '6 hours' then raise exception 'That booking started more than 6 hours ago'; end if;
      t0 := greatest(bk.start_at, coalesce((select max(i.end_at) from public.gc_intervals i join public.gc_sessions g on g.id = i.session_id
                                               where g.station_id = st.id and g.status <> 'cancelled' and i.end_at <= now()), bk.start_at));
    end if;
  end if;
  c := public.gc_customer(p_business, coalesce(nullif(p->>'customer_name', ''), lp[1]), p->>'customer_phone');
  insert into public.gc_sessions (business_id, station_id, start_at, customer_id, customer_name, customer_phone, players, booked_minutes, is_lp, lp_players, notes, booking_id, created_by, game)
  values (p_business, st.id, t0, c,
          coalesce(nullif(trim(p->>'customer_name'), ''), case when cardinality(lp) > 0 then array_to_string(lp, ' vs ') else '' end),
          (select phone from public.customers where id = c),
          greatest(coalesce((p->>'players')::int, 1), greatest(cardinality(lp), 1)), greatest(coalesce((p->>'booked_minutes')::int, 0), 0),
          cardinality(lp) > 0, lp, coalesce(p->>'notes', ''), nullif(p->>'booking_id', '')::uuid, auth.uid(), gm)
  returning id into v;
  insert into public.gc_intervals (session_id, start_at) values (v, t0);
  if nullif(p->>'booking_id', '') is not null then update public.gc_bookings set status = 'arrived' where id = (p->>'booking_id')::uuid and business_id = p_business; end if;
  return public.gc_view(v);
end $$;
