-- Loyalty card upgrade (26 Dec 2026): scratch cards beside the stamp card and points.
-- Off for every business until the owner switches them on. Prizes are picked on the server when a visit is saved;
-- the customer scratches on their card page; a prize can be used only once.

alter table public.loyalty_programs
  add column if not exists scratch_enabled boolean not null default false,
  add column if not exists scratch_every int not null default 1,          -- a scratch card every N visits
  add column if not exists scratch_min_bill numeric not null default 0,   -- only on bills of at least this amount
  add column if not exists scratch_days int not null default 30;          -- days to use it (0 = no end date)

create table if not exists public.scratch_prizes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  label text not null default '',
  type text not null check (type in ('percent', 'flat', 'free', 'points', 'none')),
  value numeric not null default 0 check (value >= 0),
  max_discount numeric not null default 0 check (max_discount >= 0),
  weight int not null default 1 check (weight between 1 and 1000),       -- chance: weight / sum of weights
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists scratch_prizes_biz on public.scratch_prizes (business_id);

create table if not exists public.scratch_cards (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  visit_id uuid unique references public.visits(id) on delete set null,
  prize_id uuid references public.scratch_prizes(id) on delete set null,
  label text not null default '',
  type text not null,
  value numeric not null default 0,
  max_discount numeric not null default 0,
  created_at timestamptz not null default now(),
  expires_at date,
  scratched_at timestamptz,
  used_at timestamptz,
  used_by uuid
);
create index if not exists scratch_cards_cust on public.scratch_cards (customer_id, used_at);
create index if not exists scratch_cards_biz on public.scratch_cards (business_id, created_at desc);

alter table public.scratch_prizes enable row level security;
alter table public.scratch_cards enable row level security;
drop policy if exists sp_read on public.scratch_prizes;
create policy sp_read on public.scratch_prizes for select using (public.is_member(business_id) or public.is_staff());
drop policy if exists sc_read on public.scratch_cards;
create policy sc_read on public.scratch_cards for select using (public.is_member(business_id) or public.is_staff());
drop policy if exists sc_cust on public.scratch_cards;
create policy sc_cust on public.scratch_cards for select using (exists (select 1 from public.customers c where c.id = scratch_cards.customer_id and c.phone = public.my_phone()));
revoke insert, update, delete on public.scratch_prizes, public.scratch_cards from anon, authenticated;

-- Short text for a prize, used in the app and on the card
create or replace function public.scratch_label(p_type text, p_value numeric, p_label text)
returns text language sql immutable as $$
  select case when coalesce(nullif(trim(p_label), ''), '') <> '' then trim(p_label)
    when p_type = 'percent' then trim(to_char(p_value, 'FM999990.##')) || '% off'
    when p_type = 'flat' then '₹' || trim(to_char(p_value, 'FM9999990.##')) || ' off'
    when p_type = 'points' then trim(to_char(p_value, 'FM9999990')) || ' bonus points'
    when p_type = 'free' then 'A free gift'
    else 'Better luck next time' end
$$;

-- Owner saves scratch settings and the prize list in one go
create or replace function public.save_scratch(p_business uuid, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare it jsonb; keep uuid[] := '{}'; v_id uuid; n int := 0;
begin
  if not public.can_write(p_business) then raise exception 'Not allowed'; end if;
  if not public.has_module(p_business, 'loyalty') then raise exception 'Loyalty isn''t in your plan. Add it from Plan & services.'; end if;
  insert into public.loyalty_programs (business_id, enabled) values (p_business, false) on conflict (business_id) do nothing;
  update public.loyalty_programs set
    scratch_enabled  = coalesce((p->>'scratch_enabled')::boolean, scratch_enabled),
    scratch_every    = greatest(1, least(50, coalesce((p->>'scratch_every')::int, scratch_every))),
    scratch_min_bill = greatest(0, least(1000000, coalesce((p->>'scratch_min_bill')::numeric, scratch_min_bill))),
    scratch_days     = greatest(0, least(365, coalesce((p->>'scratch_days')::int, scratch_days)))
  where business_id = p_business;
  if p ? 'prizes' then
    for it in select * from jsonb_array_elements(coalesce(p->'prizes', '[]')) loop
      n := n + 1;
      if n > 12 then raise exception 'Up to 12 prizes'; end if;
      if coalesce(it->>'type', '') not in ('percent', 'flat', 'free', 'points', 'none') then raise exception 'Pick a prize type'; end if;
      if it->>'type' = 'percent' and coalesce((it->>'value')::numeric, 0) > 100 then raise exception 'A percent-off prize can be at most 100 percent'; end if;
      v_id := nullif(it->>'id', '')::uuid;
      if v_id is not null and exists (select 1 from public.scratch_prizes where id = v_id and business_id = p_business) then
        update public.scratch_prizes set label = left(coalesce(it->>'label', ''), 60), type = it->>'type',
          value = greatest(0, coalesce((it->>'value')::numeric, 0)), max_discount = greatest(0, coalesce((it->>'max_discount')::numeric, 0)),
          weight = greatest(1, least(1000, coalesce((it->>'weight')::int, 1))), active = coalesce((it->>'active')::boolean, true), sort = n
        where id = v_id;
      else
        insert into public.scratch_prizes (business_id, label, type, value, max_discount, weight, active, sort)
        values (p_business, left(coalesce(it->>'label', ''), 60), it->>'type', greatest(0, coalesce((it->>'value')::numeric, 0)),
                greatest(0, coalesce((it->>'max_discount')::numeric, 0)), greatest(1, least(1000, coalesce((it->>'weight')::int, 1))),
                coalesce((it->>'active')::boolean, true), n)
        returning id into v_id;
      end if;
      keep := keep || v_id;
    end loop;
    delete from public.scratch_prizes where business_id = p_business and not (id = any (keep));
  end if;
  if (select scratch_enabled from public.loyalty_programs where business_id = p_business)
     and not exists (select 1 from public.scratch_prizes where business_id = p_business and active) then
    raise exception 'Add at least one prize before switching scratch cards on';
  end if;
end $$;

-- A visit may earn a scratch card. The prize is drawn here, on the server, weighted by each prize's chance.
create or replace function public.visit_scratch()
returns trigger language plpgsql security definer set search_path = public as $$
declare lp record; n int; pz record;
begin
  if new.customer_id is null then return new; end if;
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
drop trigger if exists visits_scratch on public.visits;
create trigger visits_scratch after insert on public.visits for each row execute function public.visit_scratch();

-- Customer scratches a card on their card page (c.html?t=token). Points prizes are added to their balance right away, once.
create or replace function public.scratch_reveal(p_token text, p_card uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c record; s record;
begin
  if length(coalesce(p_token, '')) < 16 then raise exception 'Card not found'; end if;
  select * into c from public.customers where card_token = p_token;
  if not found then raise exception 'Card not found'; end if;
  select * into s from public.scratch_cards where id = p_card and customer_id = c.id for update;
  if not found then raise exception 'Scratch card not found'; end if;
  if s.scratched_at is null then
    update public.scratch_cards set scratched_at = now(),
      used_at = case when s.type in ('points', 'none') then now() else used_at end
     where id = s.id;
    if s.type = 'points' and s.value >= 1 then
      update public.customers set points = points + floor(s.value)::int, points_earned = points_earned + floor(s.value)::int where id = c.id;
      insert into public.points_ledger (business_id, customer_id, delta, kind, note)
      values (s.business_id, c.id, floor(s.value)::int, 'adjust', 'Scratch card prize');
    end if;
  end if;
  return jsonb_build_object('id', s.id, 'label', s.label, 'type', s.type, 'value', s.value, 'max_discount', s.max_discount, 'expires_at', s.expires_at);
end $$;
grant execute on function public.scratch_reveal(text, uuid) to anon, authenticated;

-- Staff use a prize at the counter. Works once: a used card can't be used again.
create or replace function public.scratch_use(p_business uuid, p_card uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s record;
begin
  if not public.can_write(p_business) then raise exception 'Not allowed'; end if;
  update public.scratch_cards set used_at = now(), used_by = auth.uid(), scratched_at = coalesce(scratched_at, now())
   where id = p_card and business_id = p_business and used_at is null and type not in ('points', 'none')
     and (expires_at is null or expires_at >= current_date)
  returning * into s;
  if not found then
    if exists (select 1 from public.scratch_cards where id = p_card and business_id = p_business and used_at is not null) then
      raise exception 'This scratch card has already been used';
    end if;
    raise exception 'This scratch card can''t be used (expired or not found)';
  end if;
  return jsonb_build_object('id', s.id, 'label', s.label, 'type', s.type, 'value', s.value, 'max_discount', s.max_discount);
end $$;

-- Customer card page: add scratch cards (prize hidden until scratched)
create or replace function public.public_card(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'customer', jsonb_build_object('name', split_part(c.name, ' ', 1), 'stamps', c.stamps, 'cards_completed', c.cards_completed, 'visits', c.visits, 'token', c.card_token, 'points', c.points,
                                   'card_started', c.card_started, 'card_expires', c.card_expires),
    'business', jsonb_build_object('name', b.name, 'slug', b.slug, 'city', b.city, 'phone', b.phone, 'address', b.address,
                                   'google_review_link', b.google_review_link, 'icon', cat.icon, 'logo_url', b.logo_url, 'locality', b.locality),
    'program', (select to_jsonb(p) - 'business_id' - 'reward_categories' from public.loyalty_programs p where p.business_id = b.id),
    'rewards', coalesce((select jsonb_agg(to_jsonb(r) - 'business_id' order by r.visit_no) from public.loyalty_rewards r where r.business_id = b.id), '[]'),
    'offers', coalesce((select jsonb_agg(jsonb_build_object('code', k.code, 'title', k.title, 'type', k.type, 'value', k.value, 'max_discount', k.max_discount, 'min_bill', k.min_bill, 'expiry', k.expiry))
                        from public.coupons k where k.business_id = b.id and k.active and k.show_to_customers
                          and (k.expiry is null or k.expiry >= current_date) and (k.usage_limit = 0 or k.used < k.usage_limit)), '[]'),
    'scratch', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'scratched', s.scratched_at is not null, 'used', s.used_at is not null, 'expires_at', s.expires_at,
                          'label', case when s.scratched_at is not null then s.label end, 'type', case when s.scratched_at is not null then s.type end) order by s.created_at desc)
                        from public.scratch_cards s where s.customer_id = c.id
                          and (s.used_at is null or s.used_at > now() - interval '2 days')
                          and (s.expires_at is null or s.expires_at >= current_date)), '[]'))
  from public.customers c join public.businesses b on b.id = c.business_id left join public.categories cat on cat.id = b.category_id
  where c.card_token = p_token and length(p_token) >= 16
$$;

-- "Give a new card" on the Loyalty page: adds the customer (or finds them by mobile) and starts their card,
-- so a business with "cards on request" doesn't need the POS to give one. Returns the card link token.
create or replace function public.give_card(p_business uuid, p_name text, p_phone text, p_birthday date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); cc text; lp record; c record; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.can_write(p_business) then raise exception 'Not allowed'; end if;
  if not public.has_module(p_business, 'loyalty') then raise exception 'Loyalty card isn''t in your plan. Add it from Plan & services.'; end if;
  select coalesce(nullif(country_code, ''), '91') into cc from public.businesses where id = p_business;
  if length(v_phone) = 10 then v_phone := cc || v_phone; end if;
  if length(v_phone) < 11 or length(v_phone) > 15 then raise exception 'Enter a valid mobile number'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the customer''s name'; end if;
  insert into public.customers (business_id, name, phone, birthday) values (p_business, left(trim(p_name), 80), v_phone, p_birthday)
  on conflict (business_id, phone) do update set birthday = coalesce(public.customers.birthday, excluded.birthday);
  select * into lp from public.loyalty_programs where business_id = p_business;
  if found and lp.card_optin then
    update public.customers set card_started = today, card_expires = case when lp.card_days > 0 then today + lp.card_days end
     where business_id = p_business and phone = v_phone and (card_started is null or (card_expires is not null and card_expires < today));
  end if;
  select id, name, phone, card_token into c from public.customers where business_id = p_business and phone = v_phone;
  return jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'token', c.card_token);
end $$;
