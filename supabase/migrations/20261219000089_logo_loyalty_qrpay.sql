-- 19 Dec 2026 (asked for Dripin cafe, built for everyone):
--   1. Business logo (uploaded from Super admin or Business profile), shown on the feedback page and loyalty card.
--   2. Loyalty card upgrades:
--        card_optin       – only customers given a card collect stamps (POS has a "Give loyalty card" tick)
--        card_days        – card expires N days after it is given (0 = never); an expired card starts fresh
--        reward_categories/reward_scope – rewards apply only to these menu categories (e.g. coffee)
--        pos_rewards      – the POS works out the visit reward on the bill by itself
--   3. Table QR "pay first": the customer pays the restaurant's own UPI (no gateway); the order waits as
--      pending_payment; staff tap "Paid ✓" in the POS → bill saved as paid by UPI (→ Accounts), KOT prints.

---------------------------------------------------------------- 1. logo
alter table public.businesses add column if not exists logo_url text not null default '';

do $do$ begin
  if to_regclass('storage.buckets') is null then return; end if;   -- local tests have no storage schema
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('logos', 'logos', true, 1048576, array['image/jpeg', 'image/png', 'image/webp']) on conflict (id) do nothing;
  drop policy if exists logos_ins on storage.objects;
  drop policy if exists logos_upd on storage.objects;
  drop policy if exists logos_del on storage.objects;
  create policy logos_ins on storage.objects for insert to authenticated with check (bucket_id = 'logos' and exists
    (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and (public.is_staff() or public.biz_admin(b.id))));
  create policy logos_upd on storage.objects for update to authenticated using (bucket_id = 'logos' and exists
    (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and (public.is_staff() or public.biz_admin(b.id))));
  create policy logos_del on storage.objects for delete to authenticated using (bucket_id = 'logos' and exists
    (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and (public.is_staff() or public.biz_admin(b.id))));
end $do$;

create or replace function public.biz_set_logo(p_business uuid, p_url text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_staff() or public.biz_admin(p_business)) then raise exception 'Only the owner can change the logo'; end if;
  if coalesce(p_url, '') <> '' and p_url !~ ('^https://[a-z0-9]+\.supabase\.co/storage/v1/object/public/logos/' || p_business::text || '/') then
    raise exception 'Upload the logo here first';
  end if;
  update public.businesses set logo_url = coalesce(p_url, '') where id = p_business;
end $$;
grant execute on function public.biz_set_logo(uuid, text) to authenticated;

create or replace function public.public_business(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'name', b.name, 'google_review_link', b.google_review_link, 'city', b.city,
    'country_code', coalesce(nullif(b.country_code,''),'91'), 'logo_url', b.logo_url, 'locality', b.locality, 'category', cat.name, 'icon', cat.icon)
  from public.businesses b left join public.categories cat on cat.id = b.category_id
  where b.slug = p_slug and b.status in ('active','trial','pending_payment')
$$;

---------------------------------------------------------------- 2. loyalty
alter table public.loyalty_programs add column if not exists card_optin boolean not null default false;
alter table public.loyalty_programs add column if not exists card_days int not null default 0;
alter table public.loyalty_programs add column if not exists reward_categories uuid[] not null default '{}';
alter table public.loyalty_programs add column if not exists reward_scope text not null default '';
alter table public.loyalty_programs add column if not exists pos_rewards boolean not null default false;
alter table public.loyalty_programs drop constraint if exists loyalty_programs_card_days_check;
alter table public.loyalty_programs add constraint loyalty_programs_card_days_check check (card_days between 0 and 3650);
alter table public.customers add column if not exists card_started date;
alter table public.customers add column if not exists card_expires date;
alter table public.pos_bills add column if not exists reward_label text not null default '';
alter table public.pos_bills add column if not exists reward_value numeric not null default 0;

-- The reward this customer gets on a bill made of these orders (also used by the POS to show it before saving).
create or replace function public.loy_pos_reward(p_business uuid, p_customer uuid, p_orders uuid[], p_give boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lp public.loyalty_programs; c public.customers; today date := (now() at time zone 'Asia/Kolkata')::date;
        has_card boolean; expired boolean := false; n int; r public.loyalty_rewards; nx public.loyalty_rewards; base numeric := 0; top numeric := 0; v numeric := 0; lbl text := ''; sc text;
begin
  select * into lp from public.loyalty_programs where business_id = p_business;
  if not found or not lp.enabled or not public.has_module(p_business, 'loyalty') then return jsonb_build_object('on', false); end if;
  sc := coalesce(nullif(trim(lp.reward_scope), ''), '');
  if p_customer is not null then select * into c from public.customers where id = p_customer and business_id = p_business; end if;
  if c.id is null and not (lp.card_optin and p_give) then
    return jsonb_build_object('on', true, 'optin', lp.card_optin, 'has_card', false, 'can_give', lp.card_optin, 'of', lp.stamps, 'days', lp.card_days);
  end if;
  expired := lp.card_optin and c.card_started is not null and c.card_expires is not null and c.card_expires < today;
  has_card := c.id is not null and (not lp.card_optin or (c.card_started is not null and not expired));
  if not has_card and not p_give then
    return jsonb_build_object('on', true, 'optin', true, 'has_card', false, 'expired', expired, 'can_give', true, 'of', lp.stamps, 'days', lp.card_days);
  end if;
  n := case when has_card then coalesce(c.stamps, 0) else 0 end + 1;
  if lp.pos_rewards then
    select * into r from public.loyalty_rewards where business_id = p_business and visit_no = n;
    if r.visit_no is not null then
      select coalesce(sum(oi.price * oi.qty), 0), coalesce(max(oi.price), 0) into base, top
        from public.order_items oi left join public.menu_items mi on mi.id = oi.item_id
       where oi.order_id = any(p_orders) and (cardinality(lp.reward_categories) = 0 or mi.category_id = any(lp.reward_categories));
      v := case r.type when 'percent' then round(base * r.value / 100)
                       when 'flat' then least(r.value, base)
                       else case when coalesce(r.value, 0) > 0 then least(top, r.value) else top end end;
      if coalesce(r.max_discount, 0) > 0 then v := least(v, r.max_discount); end if;
      lbl := case r.type when 'percent' then trim(to_char(r.value, 'FM999')) || '% off' || case when sc <> '' then ' ' || sc else '' end
                         when 'flat' then '₹' || trim(to_char(r.value, 'FM99999')) || ' off' || case when sc <> '' then ' ' || sc else '' end
                         else coalesce(nullif(r.note, ''), 'One ' || coalesce(nullif(sc, ''), 'item') || ' free') end;
    end if;
  end if;
  select * into nx from public.loyalty_rewards where business_id = p_business and visit_no > n and visit_no <= lp.stamps order by visit_no limit 1;
  return jsonb_build_object('on', true, 'optin', lp.card_optin, 'has_card', has_card, 'give', not has_card, 'expired', expired, 'visit_no', n, 'of', lp.stamps,
    'value', v, 'label', lbl, 'scope', sc, 'need_items', r.visit_no is not null and v = 0 and base = 0 and cardinality(lp.reward_categories) > 0,
    'expires', case when has_card then c.card_expires when lp.card_days > 0 then today + lp.card_days end,
    'next', case when nx.visit_no is null then null else jsonb_build_object('visit_no', nx.visit_no, 'type', nx.type, 'value', nx.value, 'note', nx.note) end);
end $$;
revoke execute on function public.loy_pos_reward(uuid, uuid, uuid[], boolean) from public, anon, authenticated;

-- POS preview (before saving): the reward for this customer on this table / ticket
create or replace function public.pos_loyalty_preview(p_business uuid, p_phone text, p_table uuid, p_ref text, p_give boolean default false) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b public.businesses; v_ph text; v_cust uuid; v_ids uuid[];
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  select * into b from public.businesses where id = p_business;
  v_ph := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  if length(v_ph) >= 10 then v_ph := public.norm_phone(v_ph, b.country_code); select id into v_cust from public.customers where business_id = p_business and phone = v_ph; end if;
  select array_agg(o.id) into v_ids from public.orders o
   where o.business_id = p_business and o.bill_id is null and o.status not in ('cancelled', 'pending_payment') and o.created_at > now() - interval '24 hours'
     and ((p_table is not null and o.table_id = p_table) or (nullif(p_ref, '') is not null and o.pos_ref = p_ref));
  return public.loy_pos_reward(p_business, v_cust, coalesce(v_ids, '{}'), coalesce(p_give, false)) || jsonb_build_object('known', v_cust is not null);
end $$;
grant execute on function public.pos_loyalty_preview(uuid, text, uuid, text, boolean) to authenticated;

-- pos_bill: same as 20261213000067, plus the loyalty card (give_card, expiry, category-only rewards, fresh card after the last stamp)
create or replace function public.pos_bill(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ms public.menu_settings; v_ids uuid[]; v_items jsonb; v_sub numeric; v_disc numeric; v_serv numeric; v_tax numeric := 0; v_base numeric; v_total numeric; v_round numeric;
        v_paid numeric := 0; v_pay jsonb := '[]'; e jsonb; v_no int; v_bill uuid; v_label text; v_table uuid; v_kind text; v_name text; v_phone text; v_status text;
        v_nc boolean := coalesce((p->>'nc')::boolean, false); v_ncr text := left(trim(coalesce(p->>'nc_reason', '')), 120);
        b public.businesses; lp public.loyalty_programs; c public.customers; v_pts int := greatest(0, coalesce((p->>'points_use')::int, 0)); v_pval numeric := 0; v_max int; v_visit uuid;
        v_rw jsonb := '{}'; v_rwv numeric := 0; v_n int; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  select * into ms from public.menu_settings where business_id = p_business;
  select * into b from public.businesses where id = p_business;
  select array_agg(o.id order by o.created_at), (array_agg(o.table_label order by o.created_at))[1], (array_agg(o.table_id order by o.created_at))[1], (array_agg(o.kind order by o.created_at))[1],
         coalesce(nullif(trim(p->>'customer_name'),''), max(nullif(o.customer_name,''))), coalesce(nullif(regexp_replace(coalesce(p->>'customer_phone',''), '\D', '', 'g'),''), max(nullif(o.customer_phone,'')))
    into v_ids, v_label, v_table, v_kind, v_name, v_phone
    from public.orders o
   where o.business_id = p_business and o.bill_id is null and o.status not in ('cancelled', 'pending_payment') and o.created_at > now() - interval '24 hours'
     and ((nullif(p->>'table_id','') is not null and o.table_id = (p->>'table_id')::uuid) or (nullif(p->>'ref','') is not null and o.pos_ref = p->>'ref'));
  if v_ids is null then raise exception 'Nothing to bill'; end if;
  select jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'price', price, 'amount', qty * price, 'cat', cat) order by name), sum(qty * price)
    into v_items, v_sub from (select i.name, i.price, sum(i.qty) qty,
                                     coalesce((select mc.name from public.menu_items mi join public.menu_categories mc on mc.id = mi.category_id where mi.id = i.item_id), 'Other') cat
                                from public.order_items i where i.order_id = any(v_ids) group by i.name, i.price, i.item_id) x;
  v_sub := coalesce(v_sub, 0);
  if v_sub <= 0 then raise exception 'Nothing to bill'; end if;
  if v_nc and length(v_ncr) < 2 then raise exception 'Say why this bill is complimentary'; end if;

  if length(coalesce(v_phone, '')) >= 10 then
    v_phone := public.norm_phone(v_phone, b.country_code);
    select * into c from public.customers where business_id = p_business and phone = v_phone;
    if c.id is null then
      insert into public.customers (business_id, name, phone, tags) values (p_business, coalesce(nullif(trim(v_name), ''), 'Guest'), v_phone, '{New}') returning * into c;
    elsif nullif(trim(coalesce(p->>'customer_name','')), '') is not null and c.name in ('Guest', '') then
      update public.customers set name = trim(p->>'customer_name') where id = c.id returning * into c;
    end if;
    v_name := coalesce(nullif(trim(v_name), ''), c.name);
  elsif v_pts > 0 then raise exception 'Enter the customer''s mobile to use points';
  elsif coalesce((p->>'give_card')::boolean, false) then raise exception 'Enter the customer''s mobile to give a loyalty card';
  end if;

  v_disc := case when v_nc then v_sub
                 when p->>'discount_type' = 'percent' then round(v_sub * least(100, greatest(0, coalesce((p->>'discount')::numeric, 0))) / 100, 2)
                 else least(v_sub, greatest(0, coalesce((p->>'discount')::numeric, 0))) end;
  -- loyalty card reward on this visit (e.g. 20% off coffee), worked out here so the bill is always right
  if c.id is not null and not v_nc then
    v_rw := public.loy_pos_reward(p_business, c.id, v_ids, coalesce((p->>'give_card')::boolean, false));
    if not coalesce((p->>'no_reward')::boolean, false) then v_rwv := least(coalesce((v_rw->>'value')::numeric, 0), v_sub - v_disc); end if;
    v_disc := v_disc + v_rwv;
  end if;
  if v_pts > 0 and not v_nc then
    select * into lp from public.loyalty_programs where business_id = p_business;
    if not coalesce(lp.points_enabled, false) or not public.has_module(p_business, 'loyalty') then raise exception 'Loyalty points are switched off'; end if;
    if c.points < lp.points_min_redeem then raise exception 'Points can be used from % points (they have %)', lp.points_min_redeem, c.points; end if;
    v_max := least(c.points, floor((v_sub - v_disc) * lp.points_max_pct / 100.0 / lp.point_value)::int);
    if v_pts > v_max then raise exception 'At most % points on this bill', v_max; end if;
    v_pval := round(v_pts * lp.point_value, 2);
    v_disc := v_disc + v_pval;
  else v_pts := 0; end if;

  v_serv := case when v_nc then 0 else round((v_sub - v_disc) * coalesce(ms.service_charge, 0) / 100, 2) end;
  v_base := v_sub - v_disc + v_serv;
  if coalesce(ms.gst_rate, 0) > 0 and not v_nc then
    if coalesce(ms.gst_inclusive, false) then v_tax := round(v_base - v_base / (1 + ms.gst_rate / 100), 2); v_total := v_base;
    else v_tax := round(v_base * ms.gst_rate / 100, 2); v_total := v_base + v_tax; end if;
  else v_total := v_base; end if;
  v_round := round(v_total) - v_total; v_total := round(v_total);
  if not coalesce((p->>'unpaid')::boolean, false) and not v_nc then
    for e in select * from jsonb_array_elements(coalesce(p->'payments', '[]')) loop
      if coalesce((e->>'amount')::numeric, 0) > 0 then
        if e->>'mode' not in ('cash','upi','card') then raise exception 'Payment mode must be cash, UPI or card'; end if;
        v_pay := v_pay || jsonb_build_object('mode', e->>'mode', 'amount', round((e->>'amount')::numeric, 2), 'at', now());
        v_paid := v_paid + round((e->>'amount')::numeric, 2);
      end if;
    end loop;
  end if;
  if v_paid > v_total then raise exception 'Payment is more than the bill (₹%)', v_total; end if;
  v_status := case when v_paid >= v_total then 'paid' when v_paid > 0 then 'partial' else 'unpaid' end;
  perform pg_advisory_xact_lock(hashtext('pos_bill_no:' || p_business));
  select coalesce(max(bill_no), 0) + 1 into v_no from public.pos_bills where business_id = p_business;
  insert into public.pos_bills (business_id, bill_no, table_id, table_label, kind, customer_name, customer_phone, items, subtotal, discount, service, tax_rate, tax, round_off, total, paid, due, payments, status, note, created_by,
                                nc, nc_reason, customer_id, points_used, points_value, reward_label, reward_value)
  values (p_business, v_no, v_table, v_label, v_kind, left(coalesce(v_name,''), 60), left(coalesce(v_phone,''), 15), v_items, v_sub, v_disc, v_serv, case when v_nc then 0 else coalesce(ms.gst_rate, 0) end, v_tax, v_round, v_total, v_paid, v_total - v_paid, v_pay, v_status,
          left(coalesce(p->>'note',''), 200), auth.uid(), v_nc, case when v_nc then v_ncr else '' end, c.id, v_pts, v_pval,
          case when v_rwv > 0 then 'Loyalty visit ' || (v_rw->>'visit_no') || ': ' || (v_rw->>'label') else '' end, v_rwv)
  returning id into v_bill;
  update public.orders set bill_id = v_bill, status = 'served', updated_at = now() where id = any(v_ids);

  if c.id is not null and not v_nc then
    if v_pts > 0 then
      update public.customers set points = points - v_pts where id = c.id and points >= v_pts;
      if not found then raise exception 'They don''t have that many points any more'; end if;
    end if;
    insert into public.visits (business_id, customer_id, gross, discount, net, created_by, points_used, points_value, loyalty_visit, loyalty_reward)
    values (p_business, c.id, v_total + v_pval + v_rwv, v_pval + v_rwv, v_total, auth.uid(), v_pts, v_pval,
            case when coalesce((v_rw->>'has_card')::boolean, false) or coalesce((v_rw->>'give')::boolean, false) then coalesce((v_rw->>'visit_no')::int, 0) else 0 end,
            case when v_rwv > 0 then v_rw->>'label' end)
    returning id into v_visit;
    if v_pts > 0 then
      insert into public.points_ledger (business_id, customer_id, delta, kind, visit_id, note, created_by)
      values (p_business, c.id, -v_pts, 'redeem', v_visit, '₹' || v_pval || ' off POS bill ' || v_no, auth.uid());
    end if;
    select * into lp from public.loyalty_programs where business_id = p_business;
    update public.customers set visits = visits + 1, spend = spend + v_total, last_visit = now() where id = c.id;
    if coalesce(lp.enabled, false) and public.has_module(p_business, 'loyalty') then
      if not lp.card_optin then
        update public.customers set stamps = least(coalesce(stamps, 0) + 1, coalesce(lp.stamps, 10)) where id = c.id;
      elsif coalesce((v_rw->>'has_card')::boolean, false) or coalesce((v_rw->>'give')::boolean, false) then
        v_n := (v_rw->>'visit_no')::int;
        if v_n >= lp.stamps then      -- card complete: a fresh card starts today
          update public.customers set stamps = 0, cards_completed = coalesce(cards_completed, 0) + 1, card_started = today,
                 card_expires = case when lp.card_days > 0 then today + lp.card_days end where id = c.id;
        else
          update public.customers set stamps = v_n,
                 card_started = case when coalesce((v_rw->>'give')::boolean, false) then today else card_started end,
                 card_expires = case when coalesce((v_rw->>'give')::boolean, false) then (case when lp.card_days > 0 then today + lp.card_days end) else card_expires end
           where id = c.id;
        end if;
      end if;
    end if;
    update public.pos_bills set visit_id = v_visit where id = v_bill;
  end if;
  return (select to_jsonb(x) || jsonb_build_object('points_earned', coalesce((select points_earned from public.visits where id = v_visit), 0),
                                                   'points_after', (select points from public.customers where id = c.id), 'loyalty', v_rw)
            from public.pos_bills x where x.id = v_bill);
end $$;
revoke execute on function public.pos_bill(uuid, jsonb) from public, anon;
grant execute on function public.pos_bill(uuid, jsonb) to authenticated;

-- loyalty card page: logo, expiry and what the rewards apply to
create or replace function public.public_card(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'customer', jsonb_build_object('name', split_part(c.name, ' ', 1), 'stamps', c.stamps, 'cards_completed', c.cards_completed, 'visits', c.visits, 'token', c.card_token, 'points', c.points,
                                   'card_started', c.card_started, 'card_expires', c.card_expires),
    'business', jsonb_build_object('name', b.name, 'slug', b.slug, 'city', b.city, 'phone', b.phone, 'address', b.address,
                                   'google_review_link', b.google_review_link, 'icon', cat.icon, 'logo_url', b.logo_url, 'locality', b.locality),
    'program', (select to_jsonb(p) - 'business_id' - 'reward_categories' from public.loyalty_programs p where p.business_id = b.id),
    'rewards', coalesce((select jsonb_agg(to_jsonb(r) - 'business_id' order by r.visit_no) from public.loyalty_rewards r where r.business_id = b.id), '[]'),
    'offers', coalesce((select jsonb_agg(jsonb_build_object('code', k.code, 'title', k.title, 'type', k.type, 'value', k.value, 'max_discount', k.max_discount, 'min_bill', k.min_bill, 'expiry', k.expiry))
                        from public.coupons k where k.business_id = b.id and k.active and k.show_to_customers
                          and (k.expiry is null or k.expiry >= current_date) and (k.usage_limit = 0 or k.used < k.usage_limit)), '[]'))
  from public.customers c join public.businesses b on b.id = c.business_id left join public.categories cat on cat.id = b.category_id
  where c.card_token = p_token and length(p_token) >= 16
$$;

---------------------------------------------------------------- 3. table QR: pay first by UPI
alter table public.menu_settings add column if not exists qr_pay_first boolean not null default false;
alter table public.menu_settings add column if not exists qr_upi text not null default '';
alter table public.menu_settings add column if not exists qr_upi_name text not null default '';
alter table public.orders add column if not exists pay_due numeric not null default 0;

-- what the customer pays for an order (same maths as the POS bill: service charge, GST, rounding)
create or replace function public.qr_payable(p_business uuid, p_sub numeric) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare ms public.menu_settings; serv numeric; base numeric; t numeric;
begin
  select * into ms from public.menu_settings where business_id = p_business;
  serv := round(p_sub * coalesce(ms.service_charge, 0) / 100, 2); base := p_sub + serv;
  t := case when coalesce(ms.gst_rate, 0) > 0 and not coalesce(ms.gst_inclusive, false) then base + round(base * ms.gst_rate / 100, 2) else base end;
  return round(t);
end $$;

create or replace function public.orders_pay_first() returns trigger
language plpgsql security definer set search_path = public as $$
declare ms public.menu_settings;
begin
  if tg_op = 'INSERT' then
    if coalesce(new.source, 'qr') = 'qr' and new.channel is null then
      select * into ms from public.menu_settings where business_id = new.business_id;
      if coalesce(ms.qr_pay_first, false) and length(coalesce(ms.qr_upi, '')) > 3 then
        new.status := 'pending_payment'; new.pay_status := 'awaiting'; new.pay_mode := 'upi';
      end if;
    end if;
  elsif new.status = 'pending_payment' and new.total is distinct from old.total then
    new.pay_due := public.qr_payable(new.business_id, new.total);
  end if;
  return new;
end $$;
drop trigger if exists orders_pay_first on public.orders;
create trigger orders_pay_first before insert or update of total on public.orders for each row execute function public.orders_pay_first();

create or replace function public.qr_pay_info(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('pay_first', coalesce(ms.qr_pay_first, false) and length(coalesce(ms.qr_upi, '')) > 3, 'logo_url', b.logo_url)
    from public.businesses b left join public.menu_settings ms on ms.business_id = b.id where b.slug = p_slug
$$;
grant execute on function public.qr_pay_info(text) to anon, authenticated;

create or replace function public.order_status(p_id uuid, p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('order_no', o.order_no, 'status', o.status, 'total', o.total, 'table', o.table_label, 'created_at', o.created_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'price', i.price)) from public.order_items i where i.order_id = o.id), '[]'),
    'pay_due', case when o.status = 'pending_payment' then o.pay_due end,
    'upi', case when o.status = 'pending_payment' then ms.qr_upi end,
    'upi_name', case when o.status = 'pending_payment' then coalesce(nullif(ms.qr_upi_name, ''), b.name) end,
    'paid', o.pay_status = 'paid')
  from public.orders o join public.businesses b on b.id = o.business_id left join public.menu_settings ms on ms.business_id = o.business_id
  where o.id = p_id and o.token = p_token
$$;
revoke execute on function public.order_status(uuid, text) from public;
grant execute on function public.order_status(uuid, text) to anon, authenticated;

-- Staff saw the money: bill this order alone as paid (UPI by default), send it to the kitchen, mark it printed
create or replace function public.pos_qr_paid(p_order uuid, p_mode text default 'upi') returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.orders; bill jsonb; ref text;
begin
  select * into o from public.orders where id = p_order for update;
  if o.id is null or not public.can_use(o.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if o.status <> 'pending_payment' then raise exception 'This order is not waiting for payment any more'; end if;
  if coalesce(p_mode, 'upi') not in ('upi', 'cash', 'card') then raise exception 'Payment mode must be UPI, cash or card'; end if;
  ref := 'qrpay-' || replace(o.id::text, '-', '');
  update public.orders set status = 'new', pos_ref = ref, pay_status = 'paid', pay_mode = coalesce(p_mode, 'upi'), updated_at = now() where id = o.id;
  bill := public.pos_bill(o.business_id, jsonb_build_object('ref', ref, 'customer_phone', o.customer_phone, 'customer_name', o.customer_name, 'no_reward', true, 'unpaid', true));
  if (bill->>'due')::numeric > 0 then
    update public.pos_bills set paid = total, due = 0, status = 'paid',
           payments = jsonb_build_array(jsonb_build_object('mode', coalesce(p_mode, 'upi'), 'amount', total, 'at', now()))
     where id = (bill->>'id')::uuid;
  end if;
  -- back on the kitchen board (pos_bill marks billed orders served), and counted as printed: the POS prints the KOT now
  update public.orders set status = 'preparing', printed_at = coalesce(printed_at, now()), updated_at = now() where id = o.id;
  return (select to_jsonb(x) from public.pos_bills x where x.id = (bill->>'id')::uuid)
      || jsonb_build_object('order_no', o.order_no, 'items', (select jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'note', coalesce(note, ''))) from public.order_items where order_id = o.id));
end $$;
revoke execute on function public.pos_qr_paid(uuid, text) from public, anon;
grant execute on function public.pos_qr_paid(uuid, text) to authenticated;

create or replace function public.pos_qr_cancel(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or not public.can_use(o.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if o.status <> 'pending_payment' then raise exception 'This order is not waiting for payment any more'; end if;
  update public.orders set status = 'cancelled', pay_status = 'cancelled', updated_at = now() where id = o.id;
end $$;
revoke execute on function public.pos_qr_cancel(uuid) from public, anon;
grant execute on function public.pos_qr_cancel(uuid) to authenticated;

-- Loyalty tab → "Card rules"
create or replace function public.save_loyalty_rules(p_business uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cats uuid[];
begin
  if not (public.can_write(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  select coalesce(array_agg(c.id), '{}') into cats from public.menu_categories c
   where c.business_id = p_business and c.id::text in (select jsonb_array_elements_text(coalesce(p->'reward_categories', '[]')));
  insert into public.loyalty_programs (business_id) values (p_business) on conflict (business_id) do nothing;
  update public.loyalty_programs set
    card_optin = coalesce((p->>'card_optin')::boolean, card_optin),
    card_days = greatest(0, least(3650, coalesce((p->>'card_days')::int, card_days))),
    reward_categories = case when p ? 'reward_categories' then cats else reward_categories end,
    reward_scope = left(trim(coalesce(p->>'reward_scope', reward_scope)), 40),
    pos_rewards = coalesce((p->>'pos_rewards')::boolean, pos_rewards)
  where business_id = p_business;
end $$;
grant execute on function public.save_loyalty_rules(uuid, jsonb) to authenticated;
