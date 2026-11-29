-- PS5 Solo / Duo and games with their own price (e.g. GTA 6 ₹160/hr, night ₹180, no happy hour).
-- Solo / Duo uses the existing per-player price (station price = solo, extra player = duo difference; rules can set their own).
-- A game is picked when the session starts; it uses its own hourly price and only the pricing rules made for that game.
alter table public.gc_stations add column if not exists games jsonb not null default '[]';
alter table public.gc_sessions add column if not exists game text;

create or replace function public.gc_calc(p_session uuid, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.gc_sessions; st public.gc_stations; cf public.gc_settings; rules public.gc_rules[]; endt timestamptz;
        tot record; act_min numeric; charged int; amount numeric; nowr record; seg record; c record; segs jsonb := '[]'; per jsonb := '{}';
        tail jsonb := null; played int; auto_amt numeric; last_to timestamptz; n int; p text; items jsonb; items_total numeric; share numeric; segamt numeric; last_id bigint; tail_cost record; fixd numeric := 0; fo jsonb; flat_rate numeric; flat_night boolean; gm jsonb; st_type text;
begin
  select * into s from public.gc_sessions where id = p_session; if not found then return null; end if;
  select * into st from public.gc_stations where id = s.station_id;
  select * into cf from public.gc_settings where business_id = s.business_id;
  if cf.business_id is null then cf.round_minutes := 1; cf.min_minutes := 0; cf.charge_booked := true; end if;
  rules := array(select r from public.gc_rules r where r.business_id = s.business_id and r.active);
  -- a game with its own price on this station (e.g. GTA 6 on a PS5): its rate, only rules made for that game, no per-player price
  if s.game is not null then
    select g into gm from jsonb_array_elements(coalesce(st.games, '[]')) g where g->>'name' = s.game;
    if gm is not null then st.rate := (gm->>'rate')::numeric; end if;
    st.included_players := 999; st.extra_player_rate := 0; st.time_rates := null; st_type := st.type; st.type := 'game:' || s.game; st.name := st.name || ' · ' || s.game;
    rules := array(select r from public.gc_rules r where r.business_id = s.business_id and r.active and r.station_type = 'game:' || s.game);
  end if;
  endt := coalesce(s.end_at, p_now);
  tot := public.gc_cost(s.id, '-infinity', 'infinity', st, rules, s.players, endt);
  act_min := tot.ms / 60000.0;
  charged := case when tot.ms > 0 then greatest(1, round(act_min))::int else 0 end;
  if cf.min_minutes > 0 and charged > 0 then charged := greatest(charged, cf.min_minutes); end if;
  if cf.round_minutes > 1 and charged > 0 then charged := ceil(charged::numeric / cf.round_minutes)::int * cf.round_minutes; end if;
  if s.bill_mode = 'custom' and s.bill_minutes is not null then charged := s.bill_minutes;
  elsif s.bill_mode = 'booked' then if s.booked_minutes > 0 then charged := s.booked_minutes; end if;
  elsif s.bill_mode = 'played' then null;
  elsif s.booked_minutes > 0 and s.status not in ('running','paused') and charged > s.booked_minutes and charged <= s.booked_minutes + 2 then charged := s.booked_minutes;   -- stopped within 2 min of the booking
  elsif cf.charge_booked and s.booked_minutes > 0 and s.status not in ('running','paused') then charged := greatest(charged, s.booked_minutes); end if;
  nowr := public.gc_rate_at(st, rules, s.players, least(p_now, endt));
  amount := round(case when tot.ms > 0 then tot.cost * charged / act_min else charged * nowr.rate / 60 end, 2);
  played := case when tot.ms > 0 then greatest(1, round(act_min))::int else 0 end;
  -- flat price options set by Branditude for a club (e.g. per snooker frame, pool per 30 min)
  if s.bill_mode = 'flat' then
    select o into fo from jsonb_array_elements(coalesce(cf.flat_opts, '[]')) o where o->>'key' = s.bill_flat;
    if fo is not null then
      flat_night := nullif(fo->>'night_amount', '') is not null and ((s.start_at at time zone 'Asia/Kolkata')::time >= coalesce(fo->>'night_from', '00:00')::time
                    and (s.start_at at time zone 'Asia/Kolkata')::time < coalesce(fo->>'night_to', '06:00')::time);
      flat_rate := case when flat_night then (fo->>'night_amount')::numeric else (fo->>'amount')::numeric end;
      amount := round(flat_rate * greatest(coalesce(s.bill_qty, 1), 1), 2);
      charged := played;
    end if;
  end if;
  auto_amt := amount;
  if s.bill_amount is not null then amount := s.bill_amount; end if;   -- owner set the price for this bill

  if s.is_lp then
    last_to := s.start_at;
    select max(id) into last_id from public.gc_lp_segments where session_id = s.id;
    if last_id is not null then
      select to_at into last_to from public.gc_lp_segments where id = last_id;
      tail_cost := public.gc_cost(s.id, last_to, 'infinity', st, rules, s.players, endt);
    else
      tail_cost := tot;
    end if;
    for seg in select * from public.gc_lp_segments where session_id = s.id order by to_at loop
      -- a few seconds played after the last split stay with that game
      c := public.gc_cost(s.id, seg.from_at, case when seg.id = last_id and tail_cost.ms < 60000 then 'infinity' else seg.to_at end, st, rules, s.players, endt);
      share := case when tot.cost > 0 then c.cost / tot.cost when tot.ms > 0 then c.ms::numeric / tot.ms else 0 end;
      segamt := round(amount * share, 2);
      if seg.price is not null and s.bill_amount is null then fixd := fixd + seg.price - segamt; segamt := seg.price; end if;   -- price changed for this frame
      segs := segs || jsonb_build_object('id', seg.id, 'from_at', seg.from_at, 'to_at', seg.to_at, 'minutes', round(c.ms / 60000.0, 2), 'amount', segamt,
                                         'auto_amount', round(amount * share, 2), 'price_set', seg.price is not null,
                                         'winner', seg.winner, 'payers', to_jsonb(seg.payers), 'open', false);
      n := cardinality(seg.payers);
      foreach p in array seg.payers loop per := jsonb_set(per, array[p], to_jsonb(round(coalesce((per->>p)::numeric, 0) + segamt / n, 2))); end loop;
    end loop;
    if (last_id is null and tail_cost.ms >= 1000) or (last_id is not null and tail_cost.ms >= 60000) then
      share := case when tot.cost > 0 then tail_cost.cost / tot.cost when tot.ms > 0 then tail_cost.ms::numeric / tot.ms else 0 end;
      tail := jsonb_build_object('from_at', last_to, 'to_at', endt, 'minutes', round(tail_cost.ms / 60000.0, 2), 'amount', round(amount * share, 2), 'open', true);
      segs := segs || tail;
    end if;
    amount := round(amount + fixd, 2);
    foreach p in array s.lp_players loop if not per ? p then per := per || jsonb_build_object(p, 0); end if; end loop;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'qty', i.qty, 'price', i.price, 'assigned_to', i.assigned_to, 'product_id', i.product_id) order by i.id), '[]'),
         coalesce(sum(i.qty * i.price), 0)
    into items, items_total from public.gc_items i where i.session_id = s.id;

  return jsonb_build_object(
    'active_ms', tot.ms, 'active_minutes', round(act_min, 2), 'charged_minutes', charged, 'amount', amount,
    'bill_mode', s.bill_mode, 'bill_amount', s.bill_amount, 'auto_amount', auto_amt, 'bill_minutes', s.bill_minutes, 'bill_flat', s.bill_flat, 'bill_qty', s.bill_qty,
    'flat_label', fo->>'label', 'flat_rate', flat_rate, 'flat_night', flat_night, 'booked_minutes', s.booked_minutes, 'played_minutes', played,
    'rate_hour', round(case when tot.ms > 0 then tot.cost / act_min * 60 else nowr.rate end, 2),
    'rate_now', round(nowr.rate, 2), 'rule_now', nowr.rule,
    'by_rule', (select coalesce(jsonb_agg(jsonb_build_object('rule', k, 'minutes', round((v->>'ms')::numeric / 60000, 1), 'cost', round((v->>'cost')::numeric, 2))), '[]') from jsonb_each(tot.by_rule) x(k, v)),
    'segments', segs, 'tail', tail, 'per_player', per, 'lp_players', to_jsonb(s.lp_players),
    'items', items, 'items_total', round(items_total, 2),
    'remaining_ms', case when s.booked_minutes > 0 then s.booked_minutes * 60000 - tot.ms end,
    'game', s.game,
    'station', jsonb_build_object('id', st.id, 'name', st.name, 'type', coalesce(st_type, st.type)));
end $$;

create or replace function public.gc_start(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare st public.gc_stations; lp text[]; v uuid; c uuid; bk public.gc_bookings; t0 timestamptz := now(); gm text := nullif(trim(coalesce(p->>'game', '')), '');
begin
  perform public.gc_guard(p_business);
  select * into st from public.gc_stations where id = (p->>'station_id')::uuid and business_id = p_business and active;
  if not found then raise exception 'Station not found'; end if;
  if exists (select 1 from public.gc_sessions where station_id = st.id and status in ('running','paused','billing')) then raise exception '% is already in use', st.name; end if;
  if gm is not null and not exists (select 1 from jsonb_array_elements(coalesce(st.games, '[]')) g where g->>'name' = gm) then raise exception 'That game is not set up on %', st.name; end if;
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
          cardinality(lp) > 0, lp, coalesce(p->>'notes', ''), nullif(p->>'booking_id', '')::uuid, auth.uid(), case when cardinality(lp) = 0 then gm end)
  returning id into v;
  insert into public.gc_intervals (session_id, start_at) values (v, t0);
  if nullif(p->>'booking_id', '') is not null then update public.gc_bookings set status = 'arrived' where id = (p->>'booking_id')::uuid and business_id = p_business; end if;
  return public.gc_view(v);
end $$;

create or replace function public.gc_report(p_business uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare a timestamptz := p_from::timestamp at time zone 'Asia/Kolkata'; z timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Kolkata'; rng numeric;
begin
  if not (public.is_staff() or (public.has_perm(p_business, 'gaming') and public.has_perm(p_business, 'g_reports'))) then raise exception 'Your login can''t see reports. Ask the owner.'; end if;
  rng := extract(epoch from (z - a)) * 1000;
  return jsonb_build_object(
    'summary', (select jsonb_build_object('bills', count(*), 'sales', coalesce(sum(total), 0), 'gaming', coalesce(sum(game_amount), 0), 'items', coalesce(sum(items_amount), 0),
                  'discount', coalesce(sum(discount), 0), 'tax', coalesce(sum(tax), 0), 'due', coalesce(sum(due), 0), 'lp_matches', count(*) filter (where lp is not null))
                from public.gc_bills where business_id = p_business and status <> 'void' and created_at >= a and created_at < z)
             || jsonb_build_object('collected', (select coalesce(sum(amount), 0) from public.gc_payments where business_id = p_business and created_at >= a and created_at < z),
                                   'outstanding', (select coalesce(sum(due), 0) from public.gc_bills where business_id = p_business and status <> 'void')),
    'daily', (select coalesce(jsonb_agg(x order by x.d), '[]') from (select (created_at at time zone 'Asia/Kolkata')::date d, count(*) bills, sum(total) sales, sum(game_amount) gaming, sum(items_amount) items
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
