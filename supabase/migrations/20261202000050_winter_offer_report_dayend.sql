-- Gaming Loft winter offer: S1 ₹300/hr, S2 ₹250/hr, picked by staff at start for selected customers (like GTA on PS5).
update public.gc_stations st set games = coalesce((select jsonb_agg(g) from jsonb_array_elements(st.games) g where g->>'name' <> 'Winter offer'), '[]'::jsonb)
  || jsonb_build_array(jsonb_build_object('name', 'Winter offer', 'rate', case st.name when 'S1' then 300 else 250 end))
where st.business_id in (select id from public.businesses where name ilike 'gaming loft') and st.name in ('S1','S2');

-- Reports again follow the business day-end time (e.g. Gaming Loft 2:30 am), which the solo/duo report change had dropped.
create or replace function public.gc_report(p_business uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a timestamptz := public.gc_day_start(p_business, p_from); z timestamptz := public.gc_day_start(p_business, p_to + 1); rng numeric;
        de interval := coalesce((select day_end from public.gc_settings where business_id = p_business), '00:00')::interval;
begin
  if not (public.is_staff() or (public.has_perm(p_business, 'gaming') and public.has_perm(p_business, 'g_reports'))) then raise exception 'Your login can''t see reports. Ask the owner.'; end if;
  rng := extract(epoch from (z - a)) * 1000;
  return jsonb_build_object(
    'summary', (select jsonb_build_object('bills', count(*), 'sales', coalesce(sum(total), 0), 'gaming', coalesce(sum(game_amount), 0), 'items', coalesce(sum(items_amount), 0),
                  'discount', coalesce(sum(discount), 0), 'tax', coalesce(sum(tax), 0), 'due', coalesce(sum(due), 0), 'lp_matches', count(*) filter (where lp is not null))
                from public.gc_bills where business_id = p_business and status <> 'void' and created_at >= a and created_at < z)
             || jsonb_build_object('collected', (select coalesce(sum(amount), 0) from public.gc_payments where business_id = p_business and created_at >= a and created_at < z),
                                   'outstanding', (select coalesce(sum(due), 0) from public.gc_bills where business_id = p_business and status <> 'void')),
    'daily', (select coalesce(jsonb_agg(x order by x.d), '[]') from (select ((created_at at time zone 'Asia/Kolkata') - de)::date d, count(*) bills, sum(total) sales, sum(game_amount) gaming, sum(items_amount) items
              from public.gc_bills where business_id = p_business and status <> 'void' and created_at >= a and created_at < z group by 1) x),
    'by_mode', (select coalesce(jsonb_agg(x order by x.amount desc), '[]') from (select mode, sum(amount) amount from public.gc_payments
                where business_id = p_business and created_at >= a and created_at < z group by mode) x),
    'by_type', (select coalesce(jsonb_agg(x order by x.amount desc), '[]') from (select coalesce(station_type, 'Counter sale') type, count(*) n, sum(game_amount) amount
                from public.gc_bills where business_id = p_business and status <> 'void' and created_at >= a and created_at < z group by 1) x),
    'by_station', (select coalesce(jsonb_agg(x order by x.total desc, x.sort, x.name), '[]') from (
        select st.id, st.name, st.type, st.sort, k.sessions, k.gaming, k.items, k.gaming + k.items total, k.member_minutes,
          case when k.sessions > 0 then round((k.gaming + k.items) / k.sessions, 2) else 0 end avg_bill,
          round((select coalesce(sum(extract(epoch from (least(coalesce(i.end_at, now()), z) - greatest(i.start_at, a)))), 0) from public.gc_intervals i join public.gc_sessions g on g.id = i.session_id
                 where g.station_id = st.id and g.status <> 'cancelled' and i.start_at < z and coalesce(i.end_at, now()) > a) / 3600, 2) hours,
          k.gaming revenue
        from public.gc_stations st cross join lateral (
          select count(v.id) sessions, coalesce(sum(v.game_amount), 0) gaming, coalesce(sum(v.items_amount), 0) items,
                 (select coalesce(sum(u.minutes), 0) from public.gc_membership_uses u join public.gc_sessions g2 on g2.id = u.session_id
                   where g2.station_id = st.id and u.created_at >= a and u.created_at < z) member_minutes
          from public.gc_bills v join public.gc_sessions g on g.id = v.session_id
          where g.station_id = st.id and v.status <> 'void' and v.created_at >= a and v.created_at < z) k
        where st.business_id = p_business) x),
    'memberships', (select jsonb_build_object('sold', count(*), 'amount', coalesce(sum(price), 0)) from public.gc_memberships
                    where business_id = p_business and status <> 'cancelled' and created_at >= a and created_at < z),
    'peak', (select coalesce(jsonb_agg(x order by x.hour), '[]') from (select extract(hour from start_at at time zone 'Asia/Kolkata')::int as hour, count(*) sessions
             from public.gc_sessions where business_id = p_business and status = 'closed' and start_at >= a and start_at < z group by 1) x),
    'items', (select coalesce(jsonb_agg(x order by x.revenue desc), '[]') from (select i.name, sum(i.qty) qty, sum(i.qty * i.price) revenue from public.gc_items i join public.gc_bills v on v.id = i.bill_id
              where v.business_id = p_business and v.status <> 'void' and v.created_at >= a and v.created_at < z group by i.name order by 3 desc limit 20) x),
    -- stations priced per player or with games (e.g. PS5): sales split into Solo, Duo and each game
    'by_game', (select coalesce(jsonb_agg(x order by x.station, x.amount desc), '[]') from (
        select st.name station, coalesce(g.game, case when g.is_lp then 'LP' when g.players = 1 then 'Solo' when g.players = 2 then 'Duo' else g.players || ' players' end) kind,
               count(*) n, sum(v.game_amount) amount, round(sum(extract(epoch from (coalesce(g.end_at, v.created_at) - g.start_at))) / 3600, 1) hours
        from public.gc_bills v join public.gc_sessions g on g.id = v.session_id join public.gc_stations st on st.id = g.station_id
        where v.business_id = p_business and v.status <> 'void' and v.created_at >= a and v.created_at < z
          and (jsonb_array_length(coalesce(st.games, '[]')) > 0 or (st.included_players = 1 and st.extra_player_rate > 0))
        group by 1, 2) x),
    'range_hours', round(rng / 3600000, 2));
end $$;
