-- Offers can have hours, and cancelled bills drop out of the dashboard revenue.
-- Offers can have hours: Gaming Loft winter offer only 10:30 am to 7 pm (the option disappears outside, and the server refuses it).
update public.gc_stations st set games = (select jsonb_agg(case when g->>'name' = 'Winter offer' then g || '{"from":"10:30","until":"19:00"}'::jsonb else g end) from jsonb_array_elements(st.games) g)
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

-- Cancelled bills: remove the visit each one logged, so the dashboard revenue doesn't count them.
create or replace function public.gc_bill_void(p_bill uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare bl public.gc_bills;
begin
  select * into bl from public.gc_bills where id = p_bill for update; if not found then raise exception 'Bill not found'; end if;
  perform public.gc_guard(bl.business_id);
  if not (public.is_staff() or public.has_perm(bl.business_id, 'settings')) then raise exception 'Only the owner can cancel a bill'; end if;
  if bl.status = 'void' then raise exception 'Already cancelled'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  update public.gc_products pr set stock = pr.stock + i.qty::int from public.gc_items i where i.bill_id = bl.id and i.product_id = pr.id and pr.track_stock;
  delete from public.gc_payments where bill_id = bl.id;
  update public.customers set spend = greatest(0, spend - bl.total), visits = greatest(0, visits - 1) where id = bl.customer_id
    and exists (select 1 from public.visits x where x.business_id = bl.business_id and x.customer_id = bl.customer_id and x.created_at = bl.created_at);
  -- the visit logged with this bill (same moment) leaves the dashboard revenue too
  delete from public.visits x where x.business_id = bl.business_id and x.customer_id = bl.customer_id and x.created_at = bl.created_at;
  -- give back membership hours used on this bill; a cancelled membership sale ends the membership
  update public.gc_memberships m set buckets = jsonb_set(m.buckets, array[u.bucket::text, 'used'], to_jsonb(greatest(0, coalesce((m.buckets->u.bucket->>'used')::int, 0) - u.minutes)))
    from public.gc_membership_uses u where u.bill_id = bl.id and u.membership_id = m.id;
  delete from public.gc_membership_uses where bill_id = bl.id;
  update public.gc_memberships set status = 'cancelled', notes = trim(notes || ' [Bill cancelled: ' || p_reason || ']') where bill_id = bl.id;
  update public.gc_bills set status = 'void', due = 0, notes = trim(notes || ' [Cancelled: ' || p_reason || ']') where id = bl.id;
end $$;

create or replace function public.gc_bill_recalc(p_bill uuid) returns public.gc_bills
language plpgsql security definer set search_path = public as $$
declare bl public.gc_bills; cf public.gc_settings; sub numeric; game numeric; taxable numeric; vtax numeric; vtotal numeric; rounded numeric; vdue numeric;
        rows jsonb := '[]'; r jsonb; n int; i int := 0; delta numeric; share numeric; acc numeric := 0;
begin
  select * into bl from public.gc_bills where id = p_bill for update;
  cf := public.gc_cfg(bl.business_id);
  sub := round((select coalesce(sum((l->>'amount')::numeric), 0) from jsonb_array_elements(bl.lines) l), 2);
  game := round((select coalesce(sum((l->>'amount')::numeric), 0) from jsonb_array_elements(bl.lines) l where l->>'kind' = 'game'), 2);
  taxable := greatest(sub - bl.discount, 0);
  if cf.tax_inclusive then vtotal := taxable; vtax := round(vtotal - vtotal / (1 + bl.tax_percent / 100), 2);
  else vtax := round(taxable * bl.tax_percent / 100, 2); vtotal := taxable + vtax; end if;
  rounded := case when coalesce(cf.round_to, 1) <= 1 then round(vtotal)
                  when cf.round_mode = 'nearest' then round(round(vtotal, 2) / cf.round_to) * cf.round_to
                  else ceil(round(vtotal, 2) / cf.round_to) * cf.round_to end;
  -- LP bills: the change is shared equally between the players
  if bl.lp is not null and jsonb_array_length(coalesce(bl.lp->'players', '[]')) > 0 then
    n := jsonb_array_length(bl.lp->'players'); delta := rounded - bl.total;
    for r in select * from jsonb_array_elements(bl.lp->'players') loop
      i := i + 1; share := case when i = n then delta - acc else round(delta / n) end; acc := acc + share;
      rows := rows || (r || jsonb_build_object('payable', (r->>'payable')::numeric + share));
    end loop;
    bl.lp := jsonb_set(bl.lp, '{players}', rows);
  end if;
  vdue := greatest(rounded - bl.paid, 0);
  update public.gc_bills set game_amount = game, items_amount = sub - game, subtotal = sub, tax = vtax, round_off = round(rounded - vtotal, 2),
         total = rounded, due = vdue, lp = bl.lp, status = case when vdue <= 0 then 'paid' when bl.paid > 0 then 'partial' else 'unpaid' end
  where id = bl.id returning * into bl;
  -- keep the visit logged with this bill (dashboard revenue, customer spend) in step
  update public.customers c set spend = greatest(0, c.spend + (bl.total - x.net)) from public.visits x
   where x.business_id = bl.business_id and x.customer_id = bl.customer_id and x.created_at = bl.created_at and c.id = bl.customer_id and x.net <> bl.total;
  update public.visits x set net = bl.total, gross = bl.subtotal where x.business_id = bl.business_id and x.customer_id = bl.customer_id and x.created_at = bl.created_at;
  return bl;
end $$;

-- clean up bills already cancelled
with gone as (delete from public.visits x using public.gc_bills v
              where v.status = 'void' and x.business_id = v.business_id and x.customer_id = v.customer_id and x.created_at = v.created_at returning x.customer_id)
update public.customers c set visits = greatest(0, c.visits - n.k) from (select customer_id, count(*) k from gone group by 1) n where c.id = n.customer_id;
