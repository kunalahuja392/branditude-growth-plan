-- 1) Visit rhythm: each regular's recent visit days, so the app can spot people who broke their usual pattern
--    (e.g. came every Sunday, missed the last 2-3 Sundays).
-- 2) Loyalty points (optional, off by default): earn points on every bill, redeem them as a discount.

-- ---------------------------------------------------------------- 1. rhythm
create or replace function public.customer_rhythm(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_member(p_business) and not public.is_staff() then raise exception 'Not allowed'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('c', customer_id, 'd', ds)), '[]') into v from (
    select customer_id, (array_agg(d order by d desc))[1:40] as ds
    from (select distinct customer_id, (created_at at time zone 'Asia/Kolkata')::date as d
            from public.visits
           where business_id = p_business and customer_id is not null and created_at > now() - interval '365 days') x
    group by customer_id having count(*) >= 3) y;
  return v;
end $$;
revoke execute on function public.customer_rhythm(uuid) from public, anon;
grant execute on function public.customer_rhythm(uuid) to authenticated;

-- ---------------------------------------------------------------- 2. points
alter table public.loyalty_programs
  add column if not exists points_enabled    boolean      not null default false,
  add column if not exists points_per_100    numeric(8,2) not null default 5,   -- points earned per ₹100 paid
  add column if not exists point_value       numeric(8,2) not null default 1,   -- ₹ value of 1 point
  add column if not exists points_min_redeem int          not null default 50,  -- need at least this many to use them
  add column if not exists points_max_pct    int          not null default 50;  -- points can pay at most this % of a bill
do $$ begin
  alter table public.loyalty_programs add constraint lp_points_chk check (points_per_100 between 0 and 100 and point_value > 0 and point_value <= 100
    and points_min_redeem between 0 and 100000 and points_max_pct between 1 and 100);
exception when duplicate_object then null; end $$;

alter table public.customers add column if not exists points int not null default 0,
                             add column if not exists points_earned int not null default 0;
alter table public.visits add column if not exists points_earned int not null default 0,
                          add column if not exists points_used int not null default 0,
                          add column if not exists points_value numeric(12,2) not null default 0;

create table if not exists public.points_ledger (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  delta       int  not null,
  kind        text not null check (kind in ('earn','redeem','adjust')),
  visit_id    uuid references public.visits(id) on delete set null,
  note        text not null default '',
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now()
);
create index if not exists points_ledger_cust_idx on public.points_ledger(business_id, customer_id, created_at desc);
alter table public.points_ledger enable row level security;
drop policy if exists pl_read on public.points_ledger;
create policy pl_read on public.points_ledger for select using (public.is_member(business_id) or public.is_staff());
drop policy if exists pl_cust on public.points_ledger;
create policy pl_cust on public.points_ledger for select using (exists (select 1 from public.customers c where c.id = points_ledger.customer_id and c.phone = public.my_phone()));
revoke insert, update, delete on public.points_ledger from anon, authenticated;

-- Earn on every saved visit (counter visits, gaming bills, anything that writes a visit)
create or replace function public.visit_points() returns trigger
language plpgsql security definer set search_path = public as $$
declare lp record; e int;
begin
  if new.customer_id is null then return new; end if;
  select * into lp from public.loyalty_programs where business_id = new.business_id;
  if not found or not lp.points_enabled or lp.points_per_100 <= 0 then return new; end if;
  e := floor(greatest(new.net, 0) * lp.points_per_100 / 100);
  if e <= 0 then return new; end if;
  update public.visits set points_earned = e where id = new.id;
  update public.customers set points = points + e, points_earned = points_earned + e where id = new.customer_id;
  insert into public.points_ledger (business_id, customer_id, delta, kind, visit_id, created_by)
  values (new.business_id, new.customer_id, e, 'earn', new.id, new.created_by);
  return new;
end $$;
drop trigger if exists visits_points on public.visits;
create trigger visits_points after insert on public.visits for each row execute function public.visit_points();

-- Points settings (creates the program row switched off for stamps if the business never set up stamps)
create or replace function public.save_points(p_business uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_write(p_business) then raise exception 'Not allowed'; end if;
  if not public.has_module(p_business, 'loyalty') then raise exception 'Loyalty isn''t in your plan. Add it from Plan & services.'; end if;
  insert into public.loyalty_programs (business_id, enabled) values (p_business, false) on conflict (business_id) do nothing;
  update public.loyalty_programs set
    points_enabled    = coalesce((p->>'points_enabled')::boolean, points_enabled),
    points_per_100    = greatest(0, least(100, coalesce((p->>'points_per_100')::numeric, points_per_100))),
    point_value       = greatest(0.01, least(100, coalesce((p->>'point_value')::numeric, point_value))),
    points_min_redeem = greatest(0, least(100000, coalesce((p->>'points_min_redeem')::int, points_min_redeem))),
    points_max_pct    = greatest(1, least(100, coalesce((p->>'points_max_pct')::int, points_max_pct)))
  where business_id = p_business;
end $$;
revoke execute on function public.save_points(uuid, jsonb) from public, anon;
grant execute on function public.save_points(uuid, jsonb) to authenticated;

-- Manual add / take away (e.g. used points on a gaming bill, goodwill bonus, correction)
create or replace function public.adjust_points(p_business uuid, p_customer uuid, p_delta int, p_note text) returns int
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  if not public.can_write(p_business) then raise exception 'Not allowed'; end if;
  if coalesce(p_delta, 0) = 0 then raise exception 'Enter points to add or take away'; end if;
  if abs(p_delta) > 1000000 then raise exception 'That is too many points'; end if;
  update public.customers set points = points + p_delta, points_earned = points_earned + greatest(p_delta, 0)
   where id = p_customer and business_id = p_business and points + p_delta >= 0 returning points into v;
  if not found then raise exception 'They don''t have that many points'; end if;
  insert into public.points_ledger (business_id, customer_id, delta, kind, note, created_by)
  values (p_business, p_customer, p_delta, case when p_delta < 0 then 'redeem' else 'adjust' end, left(coalesce(p_note, ''), 200), auth.uid());
  return v;
end $$;
revoke execute on function public.adjust_points(uuid, uuid, int, text) from public, anon;
grant execute on function public.adjust_points(uuid, uuid, int, text) to authenticated;

-- Visit preview / save now also handle points (p_points = points the customer wants to use this visit)
drop function if exists public.preview_visit(uuid, text, numeric, text);
create or replace function public.preview_visit(p_business uuid, p_phone text, p_gross numeric, p_coupon text, p_points int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare b record; c record; k record; lp record; lr record; v_phone text; v_visit int := 0;
  v_cd numeric := 0; v_ld numeric := 0; v_use text := 'none'; v_has_lr boolean := false; v_coupon_msg text := null; v_coupon_ok boolean := true; v_next jsonb := null;
  v_disc numeric := 0; v_pon boolean := false; v_bal int := 0; v_pmax int := 0; v_puse int := 0; v_pdisc numeric := 0; v_perr text := null;
begin
  if not public.is_member(p_business) and not public.is_staff() then raise exception 'Not allowed'; end if;
  select * into b from public.businesses where id = p_business;
  v_phone := public.norm_phone(p_phone, b.country_code);
  select * into c from public.customers where business_id = p_business and phone = v_phone;
  select * into lp from public.loyalty_programs where business_id = p_business;
  select * into lr from public.loyalty_rewards where false;
  if lp.enabled and public.has_module(p_business,'loyalty') then
    v_visit := least(coalesce(c.stamps,0), lp.stamps) + 1;
    select * into lr from public.loyalty_rewards where business_id = p_business and visit_no = v_visit and visit_no <= lp.stamps;
    if found then v_has_lr := true; v_ld := public.reward_discount(lr.type, lr.value, lr.max_discount, p_gross); end if;
    select jsonb_build_object('visit', visit_no, 'type', type, 'value', value, 'note', note) into v_next
      from public.loyalty_rewards where business_id = p_business and visit_no > v_visit and visit_no <= lp.stamps order by visit_no limit 1;
  end if;
  if coalesce(trim(p_coupon),'') <> '' then
    select * into k from public.coupons where business_id = p_business and upper(code) = upper(trim(p_coupon));
    if not found then v_coupon_ok := false; v_coupon_msg := 'No coupon with this code';
    elsif not k.active then v_coupon_ok := false; v_coupon_msg := k.code || ' is paused';
    elsif k.expiry is not null and k.expiry < current_date then v_coupon_ok := false; v_coupon_msg := k.code || ' has expired';
    elsif k.usage_limit > 0 and k.used >= k.usage_limit then v_coupon_ok := false; v_coupon_msg := k.code || ' is used up';
    elsif p_gross < k.min_bill then v_coupon_ok := false; v_coupon_msg := 'Needs a bill of at least ₹' || k.min_bill::int;
    else v_cd := public.reward_discount(k.type, k.value, k.max_discount, p_gross); v_coupon_msg := k.code || ' applied';
    end if;
  end if;
  if v_coupon_ok and v_cd > 0 and v_cd > v_ld then v_use := 'coupon';
  elsif v_has_lr then v_use := 'loyalty'; end if;
  v_disc := case v_use when 'coupon' then v_cd when 'loyalty' then v_ld else 0 end;
  -- points
  v_pon := coalesce(lp.points_enabled, false) and public.has_module(p_business,'loyalty');
  if v_pon then
    v_bal := coalesce(c.points, 0);
    if v_bal >= lp.points_min_redeem then
      v_pmax := least(v_bal, floor(greatest(coalesce(p_gross,0) - v_disc, 0) * lp.points_max_pct / 100.0 / lp.point_value)::int);
    end if;
    if coalesce(p_points, 0) > 0 then
      if c.id is null then v_perr := 'New customers have no points yet';
      elsif v_bal < lp.points_min_redeem then v_perr := 'Points can be used from ' || lp.points_min_redeem || ' points (they have ' || v_bal || ')';
      elsif p_points > v_bal then v_perr := 'They only have ' || v_bal || ' points';
      elsif p_points > v_pmax then v_perr := 'At most ' || v_pmax || ' points on this bill (' || lp.points_max_pct || '% of the bill)';
      else v_puse := p_points; v_pdisc := round(p_points * lp.point_value, 2);
      end if;
    end if;
  elsif coalesce(p_points, 0) > 0 then v_perr := 'Loyalty points are switched off';
  end if;
  return jsonb_build_object(
    'customer', case when c.id is null then null else jsonb_build_object('id', c.id, 'name', c.name, 'visits', c.visits, 'spend', c.spend, 'review_status', c.review_status, 'stamps', c.stamps, 'points', c.points) end,
    'phone', v_phone,
    'loyalty_enabled', coalesce(lp.enabled,false) and public.has_module(p_business,'loyalty'), 'loyalty_stamps', lp.stamps, 'visit_no', v_visit,
    'loyalty_reward', case when not v_has_lr then null else jsonb_build_object('type', lr.type, 'value', lr.value, 'note', lr.note, 'discount', v_ld) end,
    'next_reward', v_next,
    'coupon_ok', v_coupon_ok, 'coupon_message', v_coupon_msg, 'coupon_discount', v_cd,
    'use', v_use,
    'discount', v_disc,
    'completes_card', coalesce(lp.enabled,false) and public.has_module(p_business,'loyalty') and v_visit >= coalesce(lp.stamps, 999),
    'points_enabled', v_pon, 'points', v_bal, 'point_value', lp.point_value, 'points_min', lp.points_min_redeem,
    'points_max_use', v_pmax, 'points_use', v_puse, 'points_discount', v_pdisc, 'points_error', v_perr,
    'points_will_earn', case when v_pon then floor(greatest(coalesce(p_gross,0) - v_disc - v_pdisc, 0) * lp.points_per_100 / 100)::int else 0 end);
end $$;
grant execute on function public.preview_visit(uuid, text, numeric, text, int) to authenticated;

drop function if exists public.log_visit(uuid, text, text, numeric, text);
create or replace function public.log_visit(p_business uuid, p_phone text, p_name text, p_gross numeric, p_coupon text, p_points int default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare pv jsonb; v_c uuid; v_use text; v_disc numeric; v_pdisc numeric; v_puse int; v_label text; v_stamps int; v_done int := 0; v_completed boolean; v_vid uuid; v_left int;
begin
  if not public.can_write(p_business) then raise exception '%', coalesce(public.locked_reason(p_business), 'Not allowed'); end if;
  if p_gross is null or p_gross < 0 then raise exception 'Enter the bill amount'; end if;
  pv := public.preview_visit(p_business, p_phone, p_gross, p_coupon, coalesce(p_points, 0));
  if coalesce(trim(p_coupon),'') <> '' and not (pv->>'coupon_ok')::boolean then raise exception '%', pv->>'coupon_message'; end if;
  if pv->>'points_error' is not null then raise exception '%', pv->>'points_error'; end if;
  if length(pv->>'phone') < 11 then raise exception 'Enter a valid phone number'; end if;
  v_use := pv->>'use'; v_disc := (pv->>'discount')::numeric; v_completed := (pv->>'completes_card')::boolean;
  v_puse := coalesce((pv->>'points_use')::int, 0); v_pdisc := coalesce((pv->>'points_discount')::numeric, 0);
  v_c := nullif(pv->'customer'->>'id','')::uuid;
  if v_c is null then
    if coalesce(trim(p_name),'') = '' then raise exception 'Enter the customer''s name'; end if;
    insert into public.customers (business_id, name, phone, tags) values (p_business, trim(p_name), pv->>'phone', '{New}') returning id into v_c;
  end if;
  v_stamps := case when (pv->>'loyalty_enabled')::boolean then (pv->>'visit_no')::int else (select stamps from public.customers where id = v_c) end;
  if v_completed then v_stamps := 0; v_done := 1; end if;
  update public.customers set visits = visits + 1, spend = spend + (p_gross - v_disc - v_pdisc), last_visit = now(),
         name = coalesce(nullif(trim(p_name),''), name), stamps = v_stamps, cards_completed = cards_completed + v_done
   where id = v_c;
  if v_use = 'loyalty' then
    v_label := coalesce(nullif(pv->'loyalty_reward'->>'note',''),
      case pv->'loyalty_reward'->>'type' when 'percent' then (pv->'loyalty_reward'->>'value')::numeric::int || '% off'
                                         when 'flat' then '₹' || (pv->'loyalty_reward'->>'value')::numeric::int || ' off' else 'Free gift' end);
  end if;
  if v_puse > 0 then
    update public.customers set points = points - v_puse where id = v_c and points >= v_puse;
    if not found then raise exception 'They don''t have that many points any more'; end if;
  end if;
  insert into public.visits (business_id, customer_id, gross, discount, net, coupon_code, loyalty_visit, loyalty_reward, created_by, points_used, points_value)
  values (p_business, v_c, p_gross, v_disc + v_pdisc, p_gross - v_disc - v_pdisc, case when v_use = 'coupon' then upper(trim(p_coupon)) end,
          case when (pv->>'loyalty_enabled')::boolean then (pv->>'visit_no')::int else 0 end, v_label, auth.uid(), v_puse, v_pdisc)
  returning id into v_vid;
  if v_puse > 0 then
    insert into public.points_ledger (business_id, customer_id, delta, kind, visit_id, note, created_by)
    values (p_business, v_c, -v_puse, 'redeem', v_vid, '₹' || v_pdisc || ' off the bill', auth.uid());
  end if;
  if v_use = 'coupon' then update public.coupons set used = used + 1 where business_id = p_business and upper(code) = upper(trim(p_coupon)); end if;
  select points into v_left from public.customers where id = v_c;
  return pv || jsonb_build_object('customer_id', v_c, 'net', p_gross - v_disc - v_pdisc, 'reward_label', v_label,
                                  'stamps_after', v_stamps, 'completed', v_completed, 'points_after', v_left,
                                  'points_earned', (select points_earned from public.visits where id = v_vid));
end $$;
revoke execute on function public.log_visit(uuid, text, text, numeric, text, int) from public, anon;
grant execute on function public.log_visit(uuid, text, text, numeric, text, int) to authenticated;

-- Customer's own card link shows their points too
create or replace function public.public_card(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'customer', jsonb_build_object('name', split_part(c.name, ' ', 1), 'stamps', c.stamps, 'cards_completed', c.cards_completed, 'visits', c.visits, 'token', c.card_token, 'points', c.points),
    'business', jsonb_build_object('name', b.name, 'slug', b.slug, 'city', b.city, 'phone', b.phone, 'address', b.address,
                                   'google_review_link', b.google_review_link, 'icon', cat.icon),
    'program', (select to_jsonb(p) - 'business_id' from public.loyalty_programs p where p.business_id = b.id),
    'rewards', coalesce((select jsonb_agg(to_jsonb(r) - 'business_id' order by r.visit_no) from public.loyalty_rewards r where r.business_id = b.id), '[]'),
    'offers', coalesce((select jsonb_agg(jsonb_build_object('code', k.code, 'title', k.title, 'type', k.type, 'value', k.value, 'max_discount', k.max_discount, 'min_bill', k.min_bill, 'expiry', k.expiry))
                        from public.coupons k where k.business_id = b.id and k.active and k.show_to_customers
                          and (k.expiry is null or k.expiry >= current_date) and (k.usage_limit = 0 or k.used < k.usage_limit)), '[]'))
  from public.customers c join public.businesses b on b.id = c.business_id left join public.categories cat on cat.id = b.category_id
  where c.card_token = p_token and length(p_token) >= 16
$$;

revoke execute on function public.preview_visit(uuid, text, numeric, text, int) from public, anon;
revoke execute on function public.visit_points() from public, anon, authenticated;
