-- KheloMore bookings: a game can be marked as a KheloMore booking (at start or later); its bill gets 4% off the table/game charge automatically.
alter table public.gc_sessions add column if not exists source text;
do $$ begin alter table public.gc_sessions add constraint gc_sessions_source_check check (source is null or source in ('khelomore')); exception when duplicate_object then null; end $$;

create or replace function public.gc_set_source(p_session uuid, p_source text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.gc_sessions;
begin
  select * into s from public.gc_sessions where id = p_session for update; if not found then raise exception 'Game not found'; end if;
  perform public.gc_guard(s.business_id);
  if s.status not in ('running', 'paused', 'billing') then raise exception 'This game is already billed or cancelled'; end if;
  if p_source is not null and p_source <> 'khelomore' then raise exception 'Unknown booking source'; end if;
  if p_source = 'khelomore' and s.is_lp then raise exception 'An LP match can''t be a KheloMore booking'; end if;
  update public.gc_sessions set source = p_source where id = s.id;
  return public.gc_view(s.id);
end $$;
revoke execute on function public.gc_set_source(uuid, text) from public, anon;
grant execute on function public.gc_set_source(uuid, text) to authenticated;

create or replace function public.gc_make_bill(b uuid, s public.gc_sessions, calc jsonb, p_lines jsonb, p jsonb) returns public.gc_bills
language plpgsql security definer set search_path = public as $$
declare cf public.gc_settings; sub numeric; disc numeric; taxable numeric; tax numeric; total numeric; rounded numeric; paysum numeric := 0; paid numeric; due numeric;
        cust uuid; pay jsonb; left_amt numeric; a numeric; bill public.gc_bills; lp jsonb := null; rows jsonb := '[]'; pl text; acc numeric := 0;
        pg numeric; pi numeric; common numeric; i int := 0; n int; wins int; pv jsonb; st int; done int := 0; lbl text; game numeric; km numeric := 0;
begin
  cf := public.gc_cfg(b);
  sub := round((select coalesce(sum((l->>'amount')::numeric), 0) from jsonb_array_elements(p_lines) l), 2);
  game := round((select coalesce(sum((l->>'amount')::numeric), 0) from jsonb_array_elements(p_lines) l where l->>'kind' = 'game'), 2);
  disc := least(sub, greatest(coalesce((p->>'discount')::numeric, 0), 0));
  if disc > 0 and auth.uid() is not null and not (public.is_staff() or public.has_perm(b, 'g_discount')) then raise exception 'Your login can''t give discounts. Ask the owner.'; end if;
  -- KheloMore booking: 4% off the table/game charge, automatic (no discount permission needed)
  if s.source = 'khelomore' and game > 0 then km := round(game * 0.04, 2); disc := least(sub, disc + km); end if;
  taxable := sub - disc;
  if cf.tax_inclusive then total := taxable; tax := round(total - total / (1 + cf.tax_percent / 100), 2);
  else tax := round(taxable * cf.tax_percent / 100, 2); total := taxable + tax; end if;
  rounded := case when coalesce(cf.round_to, 1) <= 1 then round(total)
                  when cf.round_mode = 'nearest' then round(round(total, 2) / cf.round_to) * cf.round_to
                  else ceil(round(total, 2) / cf.round_to) * cf.round_to end;
  for pay in select * from jsonb_array_elements(coalesce(p->'payments', '[]')) loop
    if coalesce((pay->>'amount')::numeric, 0) < 0 then raise exception 'Payment can''t be negative'; end if;
    if coalesce((pay->>'amount')::numeric, 0) > 0 and coalesce(pay->>'mode', '') not in ('cash','upi','card') then raise exception 'Unknown payment mode'; end if;
    paysum := paysum + coalesce((pay->>'amount')::numeric, 0);
  end loop;
  paid := least(paysum, rounded); due := rounded - paid;
  cust := coalesce(public.gc_customer(b, coalesce(p->>'customer_name', s.customer_name), coalesce(nullif(p->>'customer_phone', ''), s.customer_phone)), s.customer_id);

  -- LP: each player's game time + own snacks + equal share of common snacks, scaled to the final total
  if s.is_lp and calc is not null then
    n := cardinality(s.lp_players);
    common := (select coalesce(sum((x->>'qty')::numeric * (x->>'price')::numeric), 0) from jsonb_array_elements(calc->'items') x where coalesce(x->>'assigned_to', '') = '');
    foreach pl in array s.lp_players loop
      i := i + 1;
      pg := coalesce((calc->'per_player'->>pl)::numeric, 0);
      pi := round((select coalesce(sum((x->>'qty')::numeric * (x->>'price')::numeric), 0) from jsonb_array_elements(calc->'items') x where x->>'assigned_to' = pl) + common / n, 2);
      wins := (select count(*) from jsonb_array_elements(calc->'segments') x where x->>'winner' = pl);
      a := case when i = n then rounded - acc when sub > 0 then round(rounded * (pg + pi) / sub) else 0 end; acc := acc + a;
      rows := rows || jsonb_build_object('player', pl, 'wins', wins, 'game', pg, 'items', pi, 'payable', a);
    end loop;
    lp := jsonb_build_object('players', rows, 'segments',
      (select coalesce(jsonb_agg(jsonb_build_object('from_at', x->'from_at', 'to_at', x->'to_at', 'minutes', x->'minutes', 'amount', x->'amount', 'winner', x->'winner', 'payers', x->'payers')), '[]')
       from jsonb_array_elements(calc->'segments') x));
  end if;

  update public.gc_settings set bill_seq = bill_seq + 1 where business_id = b returning bill_seq into i;
  insert into public.gc_bills (business_id, number, session_id, customer_id, customer_name, customer_phone, station_name, station_type, lines, lp,
                               game_amount, items_amount, subtotal, discount, tax_percent, tax, round_off, total, paid, due, status, notes, created_by)
  values (b, cf.bill_prefix || '-' || lpad(i::text, 5, '0'), s.id, cust,
          coalesce(nullif(trim(p->>'customer_name'), ''), nullif(s.customer_name, ''), (select name from public.customers where id = cust), ''),
          (select phone from public.customers where id = cust), calc->'station'->>'name', calc->'station'->>'type', p_lines, lp,
          game, sub - game, sub, disc, cf.tax_percent, tax, round(rounded - total, 2), rounded, paid, due,
          case when due <= 0 then 'paid' when paid > 0 then 'partial' else 'unpaid' end, trim(coalesce(p->>'notes', '') || case when km > 0 then ' [KheloMore booking −4% on table: ₹' || km || ']' else '' end), auth.uid())
  returning * into bill;
  left_amt := paid;
  for pay in select * from jsonb_array_elements(coalesce(p->'payments', '[]')) loop
    a := least(coalesce((pay->>'amount')::numeric, 0), left_amt); left_amt := left_amt - a;
    if a > 0 then insert into public.gc_payments (business_id, bill_id, customer_id, mode, amount, paid_by, created_by)
                  values (b, bill.id, cust, pay->>'mode', a, nullif(pay->>'by', ''), auth.uid()); end if;
  end loop;

  -- Count it as a visit in the customer list (visits, spend, loyalty stamps and review requests keep working)
  if cust is not null then
    pv := public.preview_visit(b, (select phone from public.customers where id = cust), rounded, null);
    st := case when (pv->>'loyalty_enabled')::boolean then (pv->>'visit_no')::int else (select stamps from public.customers where id = cust) end;
    if coalesce((pv->>'completes_card')::boolean, false) then st := 0; done := 1; end if;
    if pv->>'use' = 'loyalty' then
      lbl := coalesce(nullif(pv->'loyalty_reward'->>'note', ''), case pv->'loyalty_reward'->>'type' when 'percent' then (pv->'loyalty_reward'->>'value')::numeric::int || '% off'
             when 'flat' then '₹' || (pv->'loyalty_reward'->>'value')::numeric::int || ' off' else 'Free gift' end);
    end if;
    update public.customers set visits = visits + 1, spend = spend + rounded, last_visit = now(), stamps = st, cards_completed = cards_completed + done where id = cust;
    insert into public.visits (business_id, customer_id, gross, discount, net, loyalty_visit, loyalty_reward, created_by)
    values (b, cust, sub, disc, rounded, case when (pv->>'loyalty_enabled')::boolean then (pv->>'visit_no')::int else 0 end, lbl, auth.uid());
  end if;
  return bill;
end $$;
notify pgrst, 'reload schema';
