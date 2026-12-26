-- Customers add their own visit by scanning the shop's QR (26 Dec 2026, reseller request).
-- Off for every business until the owner switches it on.
-- Guards: the customer must have opened their own card link on that phone (card token stays on the phone);
--   one visit per customer per N hours (default 12), counting staff visits too;
--   a visit that would give a reward or finish the card, or a card not started yet (cards on request), is never added this way;
--   optional "shop OKs each one" mode; the owner can change the shop code at any time (old QR stops working);
--   self visits never create scratch cards or points (no bill).

alter table public.loyalty_programs
  add column if not exists selfin_enabled boolean not null default false,
  add column if not exists selfin_hours int not null default 12 check (selfin_hours between 1 and 168),
  add column if not exists selfin_approve boolean not null default false,
  add column if not exists selfin_code text;

alter table public.visits add column if not exists source text not null default 'staff' check (source in ('staff', 'self'));

create table if not exists public.self_checkins (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'added', 'rejected')),
  visit_id uuid references public.visits(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid
);
create index if not exists self_checkins_biz on public.self_checkins (business_id, status, created_at desc);
create unique index if not exists self_checkins_one_pending on public.self_checkins (customer_id) where status = 'pending';
alter table public.self_checkins enable row level security;
drop policy if exists self_checkins_read on public.self_checkins;
create policy self_checkins_read on public.self_checkins for select using (public.is_member(business_id) or public.is_staff());
revoke insert, update, delete on public.self_checkins from anon, authenticated;

-- Scratch cards only for staff-entered visits.
create or replace function public.visit_scratch()
returns trigger language plpgsql security definer set search_path = public as $$
declare lp record; n int; pz record;
begin
  if new.customer_id is null or new.source = 'self' then return new; end if;
  select * into lp from public.loyalty_programs where business_id = new.business_id;
  if not found or not lp.scratch_enabled then return new; end if;
  if coalesce(new.gross, 0) < lp.scratch_min_bill then return new; end if;
  select count(*) into n from public.visits where business_id = new.business_id and customer_id = new.customer_id;
  if n % greatest(lp.scratch_every, 1) <> 0 then return new; end if;
  select * into pz from public.scratch_prizes where business_id = new.business_id and active
   order by -ln(1 - random()) / weight limit 1;
  if not found then return new; end if;
  insert into public.scratch_cards (business_id, customer_id, visit_id, prize_id, label, type, value, max_discount, expires_at)
  values (new.business_id, new.customer_id, new.id, pz.id, public.scratch_label(pz.type, pz.value, pz.label), pz.type, pz.value, pz.max_discount,
          case when lp.scratch_days > 0 then current_date + lp.scratch_days end)
  on conflict (visit_id) do nothing;
  return new;
end $$;

-- Adds the stamp (shared by the customer's scan and the shop's OK).
create or replace function public.selfin_add(p_business uuid, p_customer uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare lp record; c record; v_visit int; v_vid uuid;
begin
  select * into lp from public.loyalty_programs where business_id = p_business;
  select * into c from public.customers where id = p_customer and business_id = p_business for update;
  v_visit := least(coalesce(c.stamps, 0), lp.stamps) + 1;
  if lp.card_optin and (c.card_started is null or (c.card_expires is not null and c.card_expires < current_date)) then
    return jsonb_build_object('status', 'start', 'visit_no', v_visit);
  end if;
  if v_visit >= lp.stamps or exists (select 1 from public.loyalty_rewards where business_id = p_business and visit_no = v_visit) then
    return jsonb_build_object('status', 'counter', 'visit_no', v_visit);
  end if;
  update public.customers set visits = visits + 1, last_visit = now(), stamps = v_visit where id = c.id;
  insert into public.visits (business_id, customer_id, gross, discount, net, loyalty_visit, source)
  values (p_business, c.id, 0, 0, 0, v_visit, 'self') returning id into v_vid;
  return jsonb_build_object('status', 'added', 'visit_id', v_vid, 'stamps', v_visit, 'of', lp.stamps);
end $$;
revoke execute on function public.selfin_add(uuid, uuid) from public, anon, authenticated;

-- Customer scans the shop QR: c.html?in=<code>. p_tokens = the card links saved on that phone.
create or replace function public.self_checkin(p_code text, p_tokens text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare lp record; b record; c record; v_last timestamptz; v_next timestamptz; r jsonb;
begin
  if length(coalesce(p_code, '')) < 8 then return jsonb_build_object('status', 'bad_code'); end if;
  select * into lp from public.loyalty_programs where selfin_code = p_code;
  if not found or not lp.enabled or not lp.selfin_enabled or not public.has_module(lp.business_id, 'loyalty') then
    return jsonb_build_object('status', 'off');
  end if;
  select id, name into b from public.businesses where id = lp.business_id;
  if not public.biz_open(lp.business_id) then return jsonb_build_object('status', 'off'); end if;
  select * into c from public.customers
   where business_id = lp.business_id and card_token = any(coalesce(p_tokens, '{}')) and length(card_token) >= 16
   order by array_position(p_tokens, card_token) limit 1;
  if not found then return jsonb_build_object('status', 'no_card', 'business', b.name); end if;
  select max(created_at) into v_last from public.visits where customer_id = c.id and business_id = lp.business_id;
  if v_last is not null and v_last > now() - make_interval(hours => lp.selfin_hours) then
    v_next := v_last + make_interval(hours => lp.selfin_hours);
    return jsonb_build_object('status', 'wait', 'business', b.name, 'next_at', v_next, 'hours', lp.selfin_hours, 'token', c.card_token);
  end if;
  if exists (select 1 from public.self_checkins where customer_id = c.id and status = 'pending') then
    return jsonb_build_object('status', 'pending', 'business', b.name, 'token', c.card_token);
  end if;
  if lp.selfin_approve then
    -- Check now that this visit can be added by scan at all.
    if lp.card_optin and (c.card_started is null or (c.card_expires is not null and c.card_expires < current_date)) then
      return jsonb_build_object('status', 'start', 'business', b.name, 'token', c.card_token);
    end if;
    if least(coalesce(c.stamps, 0), lp.stamps) + 1 >= lp.stamps
       or exists (select 1 from public.loyalty_rewards where business_id = lp.business_id and visit_no = least(coalesce(c.stamps, 0), lp.stamps) + 1) then
      return jsonb_build_object('status', 'counter', 'business', b.name, 'token', c.card_token);
    end if;
    insert into public.self_checkins (business_id, customer_id) values (lp.business_id, c.id);
    return jsonb_build_object('status', 'pending', 'business', b.name, 'token', c.card_token);
  end if;
  r := public.selfin_add(lp.business_id, c.id);
  if r->>'status' = 'added' then
    insert into public.self_checkins (business_id, customer_id, status, visit_id, decided_at)
    values (lp.business_id, c.id, 'added', (r->>'visit_id')::uuid, now());
  end if;
  return r || jsonb_build_object('business', b.name, 'token', c.card_token);
end $$;
grant execute on function public.self_checkin(text, text[]) to anon, authenticated;

-- Owner settings. p: {enabled, hours, approve, new_code}
create or replace function public.save_selfin(p_business uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare lp record;
begin
  if not public.can_write(p_business) then raise exception '%', coalesce(public.locked_reason(p_business), 'Not allowed'); end if;
  select * into lp from public.loyalty_programs where business_id = p_business;
  if not found then raise exception 'Set up the loyalty card first'; end if;
  update public.loyalty_programs set
    selfin_enabled = coalesce((p->>'enabled')::boolean, selfin_enabled),
    selfin_hours = least(168, greatest(1, coalesce((p->>'hours')::int, selfin_hours))),
    selfin_approve = coalesce((p->>'approve')::boolean, selfin_approve),
    selfin_code = case when selfin_code is null or coalesce((p->>'new_code')::boolean, false)
                       then substr(replace(gen_random_uuid()::text, '-', ''), 1, 18) else selfin_code end
   where business_id = p_business returning * into lp;
  return jsonb_build_object('enabled', lp.selfin_enabled, 'hours', lp.selfin_hours, 'approve', lp.selfin_approve, 'code', lp.selfin_code);
end $$;
grant execute on function public.save_selfin(uuid, jsonb) to authenticated;

-- Shop OKs or turns down a waiting scan.
create or replace function public.selfin_decide(p_business uuid, p_id uuid, p_ok boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s record; r jsonb := '{}'::jsonb;
begin
  if not public.can_write(p_business) then raise exception '%', coalesce(public.locked_reason(p_business), 'Not allowed'); end if;
  select * into s from public.self_checkins where id = p_id and business_id = p_business for update;
  if not found then raise exception 'Not found'; end if;
  if s.status <> 'pending' then raise exception 'Already done'; end if;
  if p_ok then
    r := public.selfin_add(p_business, s.customer_id);
    if r->>'status' = 'start' then raise exception 'Their card isn''t started yet. Start it at the counter first.'; end if;
    if r->>'status' <> 'added' then raise exception 'Their next visit gives a reward. Stamp it at the counter instead.'; end if;
    update public.self_checkins set status = 'added', visit_id = (r->>'visit_id')::uuid, decided_at = now(), decided_by = auth.uid() where id = s.id;
  else
    update public.self_checkins set status = 'rejected', decided_at = now(), decided_by = auth.uid() where id = s.id;
  end if;
  return r || jsonb_build_object('ok', p_ok);
end $$;
grant execute on function public.selfin_decide(uuid, uuid, boolean) to authenticated;
