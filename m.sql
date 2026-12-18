-- 1) Time-limited offers (Winter offer 10:30 am–7 pm, Mon–Sat) apply only to the minutes inside the offer; the rest is normal price.
-- 2) A 30-min booking charged in full uses the club's half-hour price (Gaming Loft PS5: ₹100).
create or replace function public.gc_rate_at(st public.gc_stations, rules public.gc_rules[], players int, ts timestamptz, out rate numeric, out rule text)
language plpgsql immutable as $$
declare r public.gc_rules; best public.gc_rules; extra numeric; base numeric; band record; o jsonb; lt timestamp; nr record;
begin
  -- time-limited offer: outside its hours/days use the normal station price and rules
  o := st.games->'_offer';
  if o is not null and jsonb_typeof(o) = 'object' then
    lt := ts at time zone 'Asia/Kolkata';
    if not ((not (o ? 'days') or (o->'days') @> to_jsonb(extract(isodow from lt)::int))
            and lt::time >= coalesce(o->>'from', '00:00')::time and lt::time < coalesce(o->>'until', '23:59:59')::time) then
      nr := public.gc_rate_at(jsonb_populate_record(null::public.gc_stations, st.games->'_normal'),
                              array(select jsonb_populate_record(null::public.gc_rules, x) from jsonb_array_elements(st.games->'_nrules') x), players, ts);
      rate := nr.rate; rule := coalesce(nr.rule, 'Normal price');
      return;
    end if;
  end if;
  extra := greatest(0, coalesce(players, 1) - st.included_players) * st.extra_player_rate;
  band := public.gc_band_rate(st, ts); base := coalesce(band.rate, st.rate);
  rate := base + extra; rule := band.label;
  if rules is not null then
    foreach r in array rules loop
      if public.gc_rule_hits(r, st, ts) and (best.id is null or r.priority > best.priority or (r.priority = best.priority and r.created_at > best.created_at)) then best := r; end if;
    end loop;
  end if;
  if best.id is not null then
    rule := best.name;
    if best.per_extra_player is not null then extra := greatest(0, coalesce(players, 1) - 1) * best.per_extra_player; end if;
    rate := case best.mode when 'fixed' then best.value + extra when 'percent' then (base + extra) * (1 - best.value / 100) else base + extra + best.value end;
  end if;
  if o is not null and jsonb_typeof(o) = 'object' and rule is null then rule := o->>'name'; end if;
  rate := greatest(rate, 0);
end $$;
alter function public.gc_rate_at(public.gc_stations, public.gc_rules[], int, timestamptz) set search_path = public;

create or replace function public.gc_calc(p_session uuid, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.gc_sessions; st public.gc_stations; cf public.gc_settings; rules public.gc_rules[]; endt timestamptz;
        tot record; act_min numeric; charged int; amount numeric; nowr record; seg record; c record; segs jsonb := '[]'; per jsonb := '{}';
        tail jsonb := null; played int; auto_amt numeric; last_to timestamptz; n int; p text; items jsonb; items_total numeric; share numeric; segamt numeric; last_id bigint; tail_cost record; fixd numeric := 0; fo jsonb; flat_rate numeric; flat_night boolean; flat_happy boolean; gm jsonb; st_type text; st0 public.gc_stations; rules0 public.gc_rules[]; auto_flat text;
begin
  select * into s from public.gc_sessions where id = p_session; if not found then return null; end if;
  select * into st from public.gc_stations where id = s.station_id;
  select * into cf from public.gc_settings where business_id = s.business_id;
  if cf.business_id is null then cf.round_minutes := 1; cf.min_minutes := 0; cf.charge_booked := true; end if;
  rules := array(select r from public.gc_rules r where r.business_id = s.business_id and r.active);
  -- a game with its own price on this station (e.g. GTA 6 on a PS5): its rate, only rules made for that game, no per-player price
  st0 := st; rules0 := rules;
  if s.game is not null then
    select g into gm from jsonb_array_elements(coalesce(st.games, '[]')) g where g->>'name' = s.game;
    if gm is not null then st.rate := (gm->>'rate')::numeric; end if;
    st.included_players := 999; st.extra_player_rate := 0; st.time_rates := null; st_type := st.type; st.type := 'game:' || s.game; st.name := st.name || ' · ' || s.game;
    rules := array(select r from public.gc_rules r where r.business_id = s.business_id and r.active and r.station_type = 'game:' || s.game);
    -- an offer limited to some hours / days (e.g. Winter offer 10:30 am–7 pm, Mon–Sat): only the minutes inside it get the offer price,
    -- the rest is charged at the station's normal price and rules (happy hour, night) — handled minute by minute in gc_rate_at
    if gm is not null and (gm ? 'from' or gm ? 'until' or gm ? 'days') then
      st.games := jsonb_build_object('_offer', gm, '_normal', to_jsonb(st0), '_nrules', coalesce(to_jsonb(rules0), '[]'::jsonb));
    end if;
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
  -- a booking of exactly 30 min (stopped by 32 min, or 'Full booking' picked) uses the club's half-hour price if it has one (e.g. PS5 30 min ₹100)
  if s.booked_minutes = 30 and s.status not in ('running', 'paused') and not s.is_lp and s.game is null
     and (s.bill_mode = 'booked' or (coalesce(s.bill_mode, '') in ('', 'auto') and played <= 32)) then
    select o->>'key' into auto_flat from jsonb_array_elements(public.gc_flat_opts_for(s)) o where o->>'unit' = 'half-hour' limit 1;
  end if;
  if s.bill_mode = 'flat' or auto_flat is not null then
    select o into fo from jsonb_array_elements(coalesce(cf.flat_opts, '[]')) o where o->>'key' = coalesce(auto_flat, s.bill_flat);
    if fo is not null then
      flat_night := nullif(fo->>'night_amount', '') is not null and ((s.start_at at time zone 'Asia/Kolkata')::time >= coalesce(fo->>'night_from', '00:00')::time
                    and (s.start_at at time zone 'Asia/Kolkata')::time < coalesce(fo->>'night_to', '06:00')::time);
      flat_rate := case when flat_night then (fo->>'night_amount')::numeric else (fo->>'amount')::numeric end;
      -- daytime price for this option (e.g. happy hour half hour ₹70): happy_amount from happy_from to happy_to on happy_days (0 = Sunday)
      flat_happy := not flat_night and nullif(fo->>'happy_amount', '') is not null
        and (s.start_at at time zone 'Asia/Kolkata')::time >= coalesce(fo->>'happy_from', '00:00')::time and (s.start_at at time zone 'Asia/Kolkata')::time < coalesce(fo->>'happy_to', '23:59:59')::time
        and (not (fo ? 'happy_days') or (fo->'happy_days') @> to_jsonb(extract(dow from s.start_at at time zone 'Asia/Kolkata')::int));
      if flat_happy then flat_rate := (fo->>'happy_amount')::numeric; end if;
      amount := round(flat_rate * case when auto_flat is not null then 1 else greatest(coalesce(s.bill_qty, 1), 1) end, 2);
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
    'flat_label', fo->>'label', 'flat_rate', flat_rate, 'flat_night', flat_night, 'flat_happy', flat_happy, 'booked_minutes', s.booked_minutes, 'played_minutes', played,
    'rate_hour', round(case when tot.ms > 0 then tot.cost / act_min * 60 else nowr.rate end, 2),
    'rate_now', round(nowr.rate, 2), 'rule_now', nowr.rule,
    'by_rule', (select coalesce(jsonb_agg(jsonb_build_object('rule', k, 'minutes', round((v->>'ms')::numeric / 60000, 1), 'cost', round((v->>'cost')::numeric, 2))), '[]') from jsonb_each(tot.by_rule) x(k, v)),
    'segments', segs, 'tail', tail, 'per_player', per, 'lp_players', to_jsonb(s.lp_players),
    'items', items, 'items_total', round(items_total, 2),
    'remaining_ms', case when s.booked_minutes > 0 then s.booked_minutes * 60000 - tot.ms end,
    'game', s.game,
    'station', jsonb_build_object('id', st.id, 'name', st.name, 'type', coalesce(st_type, st.type)));
end $$;
notify pgrst, 'reload schema';
