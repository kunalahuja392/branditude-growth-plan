-- =====================================================================================================
-- Food delivery division (fooddeliveryapp.branditudeglobal.com): each restaurant gets its own ordering site +
-- web app (and, on the bigger plan, its own Android & iOS app) like Zomato / Swiggy, on the SAME backend:
--   * online orders are normal rows in public.orders (source 'online') with their own POS bill (pos_bills),
--     so they show on the kitchen board, POS bills, sales, Accounts & GST and the customer list automatically
--   * delivery by Porter (API, prepaid only, 2-wheeler), the restaurant's own riders, or pickup
--   * payment: Branditude's gateway (Razorpay, or Cashfree if the admin switches it) at 4% of the order,
--     or the restaurant's own Razorpay / Cashfree account (their actual charges, nothing from us); or cash
--   * marketing: coupons, banners on the store, loyalty + WhatsApp offers (existing modules)
--   * plans: one-time setup (₹6,999 website & web app / ₹29,999 with Android & iOS apps) + ₹2,999 a month
--   * paying the setup switches the store live (subdomain) and queues the app builds
-- =====================================================================================================

-- ---------- 1. Business type, modules, plans with a one-time setup fee ----------
insert into public.categories (name, slug, icon, sort) values ('Cloud Kitchen', 'cloud-kitchen', '🛵', 15)
on conflict (slug) do nothing;

insert into public.modules (key, name, blurb, icon, core, addon_price, sort, categories) values
  ('food_online', 'Online ordering & delivery', 'Your own ordering website and web app: menu, cart, online payment, Porter or own delivery, coupons and banners, restaurant login on the same app', '🛵', false, null, 6, '{cafe-restaurant,bakery-sweets,cloud-kitchen,hotel-homestay}'),
  ('food_apps', 'Own Android & iOS app', 'Your restaurant''s own app on Google Play and the App Store, built and updated for you', '📱', false, null, 7, '{cafe-restaurant,bakery-sweets,cloud-kitchen,hotel-homestay}')
on conflict (key) do update set name = excluded.name, blurb = excluded.blurb, icon = excluded.icon, sort = excluded.sort, categories = excluded.categories;

alter table public.packages add column if not exists setup_fee numeric(10,2) not null default 0 check (setup_fee >= 0);
alter table public.packages add column if not exists setup_label text not null default '';
alter table public.businesses add column if not exists setup_paid numeric(10,2) not null default 0;

insert into public.packages (name, slug, tagline, monthly_price, yearly_price, features, modules, categories, is_popular, sort, setup_fee, setup_label)
select * from (values
  ('Online Ordering', 'food-web', 'Your own Zomato-style ordering website & web app', 2999.00, 29990.00,
   array['Your own ordering site on your own link, opens like an app on any phone', 'Menu with photos, veg/non-veg, bestsellers, sold-out switch',
         'Online payment (UPI, cards, netbanking) or cash', 'Delivery by Porter, your own riders, or pickup',
         'Coupons, banners and offers on your store', 'Restaurant login on the same app: accept, prepare, dispatch',
         'Orders go straight into your POS, kitchen board, sales and GST accounts', 'Customer list, loyalty card and WhatsApp offers'],
   array['food_online','menu','loyalty','campaigns'], array['cafe-restaurant','bakery-sweets','cloud-kitchen','hotel-homestay'], false, 60, 6999.00, 'One-time setup: ordering website & web app'),
  ('Online Ordering + Apps', 'food-app', 'Website, web app and your own Android & iOS apps', 2999.00, 29990.00,
   array['Everything in Online Ordering', 'Your own Android app on Google Play', 'Your own iPhone app on the App Store',
         'Your logo, name and colours; customers and restaurant team use the same app', 'App updates included every month'],
   array['food_online','food_apps','menu','loyalty','campaigns'], array['cafe-restaurant','bakery-sweets','cloud-kitchen','hotel-homestay'], true, 61, 29999.00, 'One-time setup: website, web app, Android & iOS apps')
) v(name, slug, tagline, monthly_price, yearly_price, features, modules, categories, is_popular, sort, setup_fee, setup_label)
where not exists (select 1 from public.packages p where p.slug = v.slug);

-- Division settings (public): site address, whether wildcard subdomains are switched on, our gateway and fee
insert into public.settings (key, value, public) values ('food', jsonb_build_object(
  'site_url', 'https://fooddeliveryapp.branditudeglobal.com', 'wildcard', false, 'fee_pct', 4, 'platform_gateway', 'razorpay',
  'headline', 'Your own Zomato-style ordering app. No commission.'), true)
on conflict (key) do nothing;

-- Setup still owed by the business that is calling (for a new sign-up: the full fee)
create or replace function public.setup_due(p_package uuid, p_business uuid default null) returns numeric
language sql stable security definer set search_path = public as $$
  select greatest(coalesce((select setup_fee from public.packages where id = p_package), 0)
    - coalesce(case when p_business is not null then (select setup_paid from public.businesses where id = p_business) end, 0), 0)
$$;

-- quote(): same as before, plus the one-time setup line (shown on the store before paying)
create or replace function public.quote(p_package uuid, p_billing text, p_products uuid[], p_promo text, p_category uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_pkg numeric := 0; v_prod numeric := 0; v_promo numeric := 0; v_setup numeric := 0; v_sub numeric; v_gst numeric; r record; pc record;
  v_lines jsonb := '[]'; v_msg text := null; v_ref boolean := false; v_who text;
begin
  if p_billing not in ('monthly','yearly') then p_billing := 'monthly'; end if;
  if p_package is not null then
    select * into r from public.packages where id = p_package and active;
    if not found then raise exception 'Package not available'; end if;
    v_pkg := public.package_price(p_package, p_billing);
    v_lines := v_lines || jsonb_build_object('label', r.name || ' plan (' || case when p_billing='yearly' then '1 year' else '1 month' end || ')', 'amount', v_pkg);
    v_setup := coalesce(r.setup_fee, 0);
    if v_setup > 0 then v_lines := v_lines || jsonb_build_object('label', coalesce(nullif(r.setup_label, ''), 'One-time setup'), 'amount', v_setup); end if;
  end if;
  for r in select p.* from public.products p where p.id = any(coalesce(p_products,'{}')) and p.active
           and (p_category is null or not exists (select 1 from public.product_categories x where x.product_id = p.id)
                or exists (select 1 from public.product_categories x where x.product_id = p.id and x.category_id = p_category)) loop
    v_prod := v_prod + r.price;
    v_lines := v_lines || jsonb_build_object('label', r.name || case when r.billing='monthly' then ' (1 month)' else '' end, 'amount', r.price);
  end loop;
  if coalesce(trim(p_promo),'') <> '' then
    select * into pc from public.promo_codes where upper(code) = upper(trim(p_promo));
    if not found or not pc.active then v_msg := 'Promo code not valid';
    elsif pc.valid_until is not null and pc.valid_until < current_date then v_msg := 'Promo code has expired';
    elsif pc.max_uses is not null and pc.used >= pc.max_uses then v_msg := 'Promo code has been fully used';
    elsif pc.package_ids is not null and (p_package is null or not p_package = any(pc.package_ids)) then v_msg := 'Promo code does not apply to this plan';
    elsif pc.value = 0 then
      v_ref := true; select name into v_who from public.agents where id = pc.agent_id;
      v_msg := 'Referral code applied' || coalesce(' (referred by ' || v_who || ')', '');
    else
      v_promo := case when pc.type = 'percent' then round(v_pkg * pc.value / 100.0, 2) else least(pc.value, v_pkg) end;
      v_lines := v_lines || jsonb_build_object('label', 'Promo ' || upper(pc.code), 'amount', -v_promo);
      v_msg := 'Promo applied';
    end if;
  end if;
  v_sub := greatest(v_pkg + v_setup + v_prod - v_promo, 0);
  v_gst := round(v_sub * public.gst_rate(), 2);
  return jsonb_build_object('lines', v_lines, 'subtotal', v_sub, 'gst', v_gst, 'total', v_sub + v_gst, 'setup', v_setup,
                            'promo_ok', v_promo > 0 or v_ref, 'referral', v_ref, 'promo_message', v_msg);
end $$;

-- Plan payments made later (renewal, switching plan, upgrading web → apps) add only the setup still owed.
-- Sign-up payments (they carry lead_id) already include it through quote(); here we only note it.
create or replace function public.payment_setup_fee() returns trigger
language plpgsql security definer set search_path = public as $$
declare v numeric; v_label text;
begin
  if new.kind <> 'subscription' or nullif(new.meta->>'package_id', '') is null or new.meta ? 'setup_fee' then return new; end if;
  v := public.setup_due((new.meta->>'package_id')::uuid, new.business_id);
  if v <= 0 then return new; end if;
  new.meta := new.meta || jsonb_build_object('setup_fee', v);
  if new.lead_id is null then
    select coalesce(nullif(setup_label, ''), 'one-time setup') into v_label from public.packages where id = (new.meta->>'package_id')::uuid;
    new.amount := new.amount + v; new.gst := round(new.amount * public.gst_rate(), 2); new.total := new.amount + new.gst;
    new.description := new.description || ' + ' || lower(v_label);
  end if;
  return new;
end $$;
drop trigger if exists payments_setup_fee on public.payments;
create trigger payments_setup_fee before insert on public.payments for each row execute function public.payment_setup_fee();

-- ---------- 2. Store settings, gateway keys, marketing ----------
create table if not exists public.fd_settings (
  business_id      uuid primary key references public.businesses(id) on delete cascade,
  subdomain        text not null unique check (subdomain ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$'),
  custom_domain    text unique,
  live             boolean not null default false,      -- switched on when the setup is paid
  accepting        boolean not null default true,       -- "Open for orders" switch
  open_time        time not null default '10:00',
  close_time       time not null default '23:00',       -- before open_time = closes after midnight
  closed_days      int[] not null default '{}',         -- 0 = Sunday
  prep_minutes     int not null default 20 check (prep_minutes between 5 and 120),
  min_order        numeric(10,2) not null default 0,
  delivery_on      boolean not null default true,
  pickup_on        boolean not null default true,
  delivery_by      text not null default 'porter' check (delivery_by in ('porter', 'own')),
  radius_km        numeric(5,2) not null default 6 check (radius_km between 0.5 and 30),
  fee_base         numeric(10,2) not null default 30,   -- delivery fee charged to the customer
  fee_base_km      numeric(5,2) not null default 2,     -- included in the base fee
  fee_per_km       numeric(10,2) not null default 10,
  free_above       numeric(10,2),                       -- free delivery on orders above this
  packaging_fee    numeric(10,2) not null default 0,
  cod_on           boolean not null default true,       -- cash: pickup or own riders only (Porter takes prepaid orders only)
  online_on        boolean not null default true,
  gateway          text not null default 'branditude' check (gateway in ('branditude', 'own_razorpay', 'own_cashfree')),
  fee_to_customer  boolean not null default false,      -- add our 4% to the customer's bill as a "convenience fee"
  lat              double precision,
  lng              double precision,
  pickup_address   text not null default '',
  pincode          text not null default '',
  pickup_phone     text not null default '',
  tagline          text not null default '',
  cuisines         text not null default '',
  color            text not null default '#e23744' check (color ~ '^#[0-9a-fA-F]{6}$'),
  logo_url         text not null default '',
  cover_url        text not null default '',
  app_name         text not null default '',
  play_url         text not null default '',
  appstore_url     text not null default '',
  payout_upi       text not null default '',
  payout_bank      text not null default '',             -- "Name, A/c ending, IFSC" for our settlements
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- Restaurant's own gateway / Porter keys: never readable from the app (only the edge functions use them)
create table if not exists public.fd_keys (
  business_id  uuid not null references public.businesses(id) on delete cascade,
  provider     text not null check (provider in ('razorpay', 'cashfree', 'porter')),
  key_id       text not null default '',
  key_secret   text not null default '',
  extra        text not null default '',
  updated_at   timestamptz not null default now(),
  primary key (business_id, provider)
);
create table if not exists public.fd_coupons (
  id              uuid primary key default gen_random_uuid(),
  business_id     uuid not null references public.businesses(id) on delete cascade,
  code            text not null check (code ~ '^[A-Z0-9]{3,20}$'),
  title           text not null default '',
  kind            text not null default 'percent' check (kind in ('percent', 'flat', 'free_delivery')),
  value           numeric(10,2) not null default 0 check (value >= 0),
  max_off         numeric(10,2),
  min_order       numeric(10,2) not null default 0,
  first_order     boolean not null default false,
  per_customer    int not null default 0,          -- 0 = no limit
  valid_till      date,
  max_uses        int,
  used            int not null default 0,
  show_on_store   boolean not null default true,
  active          boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (business_id, code)
);
create table if not exists public.fd_banners (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id) on delete cascade,
  title        text not null check (length(trim(title)) between 1 and 60),
  subtitle     text not null default '',
  image_url    text not null default '',
  coupon_code  text not null default '',
  ends_on      date,
  sort         int not null default 100,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create table if not exists public.fd_addresses (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  label       text not null default 'Home',
  name        text not null default '',
  line        text not null check (length(trim(line)) between 5 and 200),
  landmark    text not null default '',
  pincode     text not null default '',
  lat         double precision,
  lng         double precision,
  created_at  timestamptz not null default now()
);
create index if not exists fd_addresses_user on public.fd_addresses (user_id, created_at desc);
-- Money we collected on the restaurant's behalf (our gateway) and paid out
create table if not exists public.fd_payouts (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id) on delete cascade,
  amount       numeric(12,2) not null check (amount > 0),
  paid_on      date not null default current_date,
  utr          text not null default '',
  note         text not null default '',
  created_by   uuid,
  created_at   timestamptz not null default now()
);
-- Android / iOS builds (queued when the app plan's setup is paid; a GitHub workflow builds them)
create table if not exists public.fd_app_builds (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id) on delete cascade,
  platform     text not null check (platform in ('android', 'ios')),
  status       text not null default 'queued' check (status in ('queued', 'building', 'built', 'submitted', 'live', 'failed')),
  version      int not null default 1,
  run_url      text not null default '',
  artifact_url text not null default '',
  store_url    text not null default '',
  note         text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists fd_app_builds_biz on public.fd_app_builds (business_id, platform, created_at desc);

alter table public.fd_settings enable row level security;
alter table public.fd_keys enable row level security;
alter table public.fd_coupons enable row level security;
alter table public.fd_banners enable row level security;
alter table public.fd_addresses enable row level security;
alter table public.fd_payouts enable row level security;
alter table public.fd_app_builds enable row level security;

drop policy if exists fds_read on public.fd_settings;  create policy fds_read on public.fd_settings for select using (public.is_member(business_id) or public.is_staff());
drop policy if exists fds_admin on public.fd_settings; create policy fds_admin on public.fd_settings for all using (public.is_staff()) with check (public.is_staff());
-- fd_keys: no policies → nobody but the service role
do $$ declare t text; begin
  foreach t in array array['fd_coupons', 'fd_banners'] loop
    execute format('drop policy if exists %1$s_read on public.%1$s', t);
    execute format('create policy %1$s_read on public.%1$s for select using (public.is_member(business_id) or public.is_staff())', t);
    execute format('drop policy if exists %1$s_write on public.%1$s', t);
    execute format('create policy %1$s_write on public.%1$s for all using (public.can_use(business_id, ''food_online'')) with check (public.can_use(business_id, ''food_online''))', t);
  end loop;
end $$;
drop policy if exists fda_own on public.fd_addresses; create policy fda_own on public.fd_addresses for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists fdp_read on public.fd_payouts;  create policy fdp_read on public.fd_payouts for select using (public.is_member(business_id) or public.is_staff());
drop policy if exists fdp_admin on public.fd_payouts; create policy fdp_admin on public.fd_payouts for all using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists fdb_read on public.fd_app_builds;  create policy fdb_read on public.fd_app_builds for select using (public.is_member(business_id) or public.is_staff());
drop policy if exists fdb_admin on public.fd_app_builds; create policy fdb_admin on public.fd_app_builds for all using (public.is_staff()) with check (public.is_staff());
grant select on public.fd_settings, public.fd_payouts, public.fd_app_builds to authenticated;
grant insert, update, delete on public.fd_payouts, public.fd_app_builds to authenticated;
grant select, insert, update, delete on public.fd_coupons, public.fd_banners, public.fd_addresses to authenticated;
revoke all on public.fd_keys from anon, authenticated;

-- ---------- 3. Orders: online orders in the same table ----------
alter table public.orders drop constraint if exists orders_source_chk;
alter table public.orders add constraint orders_source_chk check (source in ('qr', 'pos', 'online'));
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check check (status in ('pending_payment', 'new', 'preparing', 'ready', 'out_for_delivery', 'served', 'delivered', 'cancelled', 'rejected'));
alter table public.orders add column if not exists customer_user uuid references auth.users(id) on delete set null;
alter table public.orders add column if not exists address jsonb;                 -- {name, line, landmark, pincode, lat, lng}
alter table public.orders add column if not exists distance_km numeric(6,2);
alter table public.orders add column if not exists subtotal numeric(10,2) not null default 0;
alter table public.orders add column if not exists discount numeric(10,2) not null default 0;
alter table public.orders add column if not exists coupon_code text not null default '';
alter table public.orders add column if not exists delivery_fee numeric(10,2) not null default 0;
alter table public.orders add column if not exists packaging_fee numeric(10,2) not null default 0;
alter table public.orders add column if not exists tax numeric(10,2) not null default 0;
alter table public.orders add column if not exists convenience_fee numeric(10,2) not null default 0;
alter table public.orders add column if not exists platform_fee numeric(10,2) not null default 0;     -- our 4% (our gateway only)
alter table public.orders add column if not exists pay_mode text not null default '';                -- 'cod' | 'online'
alter table public.orders add column if not exists pay_status text not null default '';              -- pending | paid | failed | refund_due | refunded | cod
alter table public.orders add column if not exists gateway text not null default '';                 -- branditude_razorpay | branditude_cashfree | own_razorpay | own_cashfree
alter table public.orders add column if not exists gw_order text not null default '';
alter table public.orders add column if not exists gw_payment text not null default '';
alter table public.orders add column if not exists delivery_by text not null default '';             -- porter | own | pickup
alter table public.orders add column if not exists porter_order text not null default '';
alter table public.orders add column if not exists porter_status text not null default '';
alter table public.orders add column if not exists porter_fare numeric(10,2);
alter table public.orders add column if not exists tracking_url text not null default '';
alter table public.orders add column if not exists rider_name text not null default '';
alter table public.orders add column if not exists rider_phone text not null default '';
alter table public.orders add column if not exists prep_minutes int;
alter table public.orders add column if not exists accepted_at timestamptz;
alter table public.orders add column if not exists done_at timestamptz;
alter table public.orders add column if not exists reject_reason text not null default '';
alter table public.orders add column if not exists rating int check (rating between 1 and 5);
alter table public.orders add column if not exists rating_note text not null default '';
create index if not exists orders_online on public.orders (business_id, created_at desc) where source = 'online';
create index if not exists orders_customer on public.orders (customer_user, created_at desc) where customer_user is not null;
-- customers see their own online orders
drop policy if exists orders_customer_read on public.orders;
create policy orders_customer_read on public.orders for select using (customer_user = auth.uid());
drop policy if exists order_items_customer_read on public.order_items;
create policy order_items_customer_read on public.order_items for select using (exists (select 1 from public.orders o where o.id = order_id and o.customer_user = auth.uid()));
-- the old QR/POS screens may only move QR/POS orders; online orders go through fd_set_status()
drop policy if exists orders_upd on public.orders;
create policy orders_upd on public.orders for update using (public.can_use(business_id, 'menu') and source <> 'online') with check (public.can_use(business_id, 'menu'));

-- ---------- 4. Helpers ----------
create or replace function public.fd_km(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision) returns numeric
language sql immutable as $$
  select round((2 * 6371 * asin(sqrt(power(sin(radians(b_lat - a_lat) / 2), 2) + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2))))::numeric, 2)
$$;
create or replace function public.fd_open_now(s public.fd_settings) returns boolean
language sql stable as $$
  select s.accepting and not (extract(dow from now() at time zone 'Asia/Kolkata')::int = any(s.closed_days)) and (
    case when s.close_time > s.open_time then (now() at time zone 'Asia/Kolkata')::time between s.open_time and s.close_time
         else (now() at time zone 'Asia/Kolkata')::time >= s.open_time or (now() at time zone 'Asia/Kolkata')::time <= s.close_time end)
$$;
create or replace function public.fd_fee_pct() returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select (value->>'fee_pct')::numeric from public.settings where key = 'food'), 4)
$$;
-- Store is open to customers: plan open, module on, setup paid (live). Owners can preview before.
create or replace function public.fd_biz_live(b uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.biz_open(b) and public.has_module(b, 'food_online') and coalesce((select live from public.fd_settings where business_id = b), false)
$$;
create or replace function public.fd_default_sub(b uuid) returns text language plpgsql security definer set search_path = public as $$
declare base text; s text; n int := 0;
begin
  base := left(trim(both '-' from regexp_replace(lower(coalesce((select name from public.businesses where id = b), 'restaurant')), '[^a-z0-9]+', '-', 'g')), 32);
  if length(base) < 3 then base := 'restaurant'; end if;
  s := base;
  while exists (select 1 from public.fd_settings where subdomain = s) or s in ('www', 'api', 'app', 'admin', 'mail', 'scale', 'gamingclubs', 'fooddeliveryapp') loop
    n := n + 1; s := base || '-' || n;
  end loop;
  return s;
end $$;
create or replace function public.fd_ensure(b uuid) returns public.fd_settings language plpgsql security definer set search_path = public as $$
declare s public.fd_settings;
begin
  select * into s from public.fd_settings where business_id = b;
  if s.business_id is null then
    insert into public.fd_settings (business_id, subdomain, pickup_address, pickup_phone, app_name)
    select b, public.fd_default_sub(b), coalesce(x.address, ''), coalesce(x.phone, ''), x.name from public.businesses x where x.id = b
    on conflict (business_id) do nothing;
    insert into public.menu_settings (business_id) values (b) on conflict do nothing;
    select * into s from public.fd_settings where business_id = b;
  end if;
  return s;
end $$;
revoke execute on function public.fd_ensure(uuid), public.fd_default_sub(uuid) from public, anon, authenticated;

-- Setup paid → store live, apps queued
create or replace function public.fd_payment_confirmed() returns trigger
language plpgsql security definer set search_path = public as $$
declare pk public.packages;
begin
  if new.status <> 'confirmed' or old.status = 'confirmed' or new.kind <> 'subscription' or nullif(new.meta->>'package_id', '') is null then return new; end if;
  select * into pk from public.packages where id = (new.meta->>'package_id')::uuid;
  if coalesce(pk.setup_fee, 0) > 0 then
    update public.businesses set setup_paid = greatest(setup_paid, pk.setup_fee) where id = new.business_id;
  end if;
  if 'food_online' = any(coalesce(pk.modules, '{}')) then
    perform public.fd_ensure(new.business_id);
    update public.fd_settings set live = true, updated_at = now() where business_id = new.business_id;
  end if;
  if 'food_apps' = any(coalesce(pk.modules, '{}')) then
    insert into public.fd_app_builds (business_id, platform)
    select new.business_id, p from unnest(array['android', 'ios']) p
    where not exists (select 1 from public.fd_app_builds x where x.business_id = new.business_id and x.platform = p);
  end if;
  return new;
end $$;
drop trigger if exists payments_fd_confirmed on public.payments;
create trigger payments_fd_confirmed after update of status on public.payments for each row execute function public.fd_payment_confirmed();

-- ---------- 5. Owner: settings ----------
create or replace function public.fd_settings_get(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.fd_settings; site jsonb := (select value from public.settings where key = 'food');
begin
  if not (public.is_member(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  s := public.fd_ensure(p_business);
  return to_jsonb(s) || jsonb_build_object(
    'open_now', public.fd_open_now(s), 'site', site, 'fee_pct', public.fd_fee_pct(),
    'store_url', case when coalesce((site->>'wildcard')::boolean, false) then 'https://' || s.subdomain || '.' || regexp_replace(site->>'site_url', '^https?://', '')
                      else rtrim(site->>'site_url', '/') || '/r/' || s.subdomain end,
    'keys', (select coalesce(jsonb_object_agg(provider, jsonb_build_object('key_id', case when length(key_id) > 8 then left(key_id, 8) || '…' else key_id end, 'set', key_secret <> '')), '{}') from public.fd_keys where business_id = p_business),
    'builds', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from public.fd_app_builds x where x.business_id = p_business), '[]'),
    'has_apps', public.has_module(p_business, 'food_apps'));
end $$;

create or replace function public.fd_settings_save(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k text; allowed text[] := array['accepting','open_time','close_time','closed_days','prep_minutes','min_order','delivery_on','pickup_on','delivery_by','radius_km',
  'fee_base','fee_base_km','fee_per_km','free_above','packaging_fee','cod_on','online_on','gateway','fee_to_customer','lat','lng','pickup_address','pincode','pickup_phone',
  'tagline','cuisines','color','logo_url','cover_url','app_name','payout_upi','payout_bank','subdomain'];
  s public.fd_settings;
begin
  if not (public.can_use(p_business, 'food_online') and public.has_perm(p_business, 'settings')) and not public.is_staff() then
    -- staff with menu access may only open / close the store
    if public.can_use(p_business, 'food_online') and (select array_agg(x) from jsonb_object_keys(p) x) <@ array['accepting'] then null;
    else raise exception 'Only the owner can change store settings'; end if;
  end if;
  s := public.fd_ensure(p_business);
  if p ? 'subdomain' then
    p := jsonb_set(p, '{subdomain}', to_jsonb(lower(trim(p->>'subdomain'))));
    if p->>'subdomain' in ('www', 'api', 'app', 'admin', 'mail', 'scale', 'gamingclubs', 'fooddeliveryapp') then raise exception 'That name is reserved. Try another.'; end if;
    if exists (select 1 from public.fd_settings where subdomain = p->>'subdomain' and business_id <> p_business) then raise exception 'That web address is taken. Try another.'; end if;
  end if;
  if p->>'gateway' in ('own_razorpay', 'own_cashfree') and not exists (select 1 from public.fd_keys where business_id = p_business and provider = case p->>'gateway' when 'own_razorpay' then 'razorpay' else 'cashfree' end and key_secret <> '') then
    raise exception 'Add your gateway keys first, then switch to it.';
  end if;
  update public.fd_settings f set
    accepting = coalesce((p->>'accepting')::boolean, f.accepting), open_time = coalesce((p->>'open_time')::time, f.open_time), close_time = coalesce((p->>'close_time')::time, f.close_time),
    closed_days = case when p ? 'closed_days' then array(select (jsonb_array_elements_text(p->'closed_days'))::int) else f.closed_days end,
    prep_minutes = coalesce((p->>'prep_minutes')::int, f.prep_minutes), min_order = coalesce((p->>'min_order')::numeric, f.min_order),
    delivery_on = coalesce((p->>'delivery_on')::boolean, f.delivery_on), pickup_on = coalesce((p->>'pickup_on')::boolean, f.pickup_on),
    delivery_by = coalesce(p->>'delivery_by', f.delivery_by), radius_km = coalesce((p->>'radius_km')::numeric, f.radius_km),
    fee_base = coalesce((p->>'fee_base')::numeric, f.fee_base), fee_base_km = coalesce((p->>'fee_base_km')::numeric, f.fee_base_km), fee_per_km = coalesce((p->>'fee_per_km')::numeric, f.fee_per_km),
    free_above = case when p ? 'free_above' then nullif(p->>'free_above', '')::numeric else f.free_above end,
    packaging_fee = coalesce((p->>'packaging_fee')::numeric, f.packaging_fee), cod_on = coalesce((p->>'cod_on')::boolean, f.cod_on), online_on = coalesce((p->>'online_on')::boolean, f.online_on),
    gateway = coalesce(p->>'gateway', f.gateway), fee_to_customer = coalesce((p->>'fee_to_customer')::boolean, f.fee_to_customer),
    lat = case when p ? 'lat' then nullif(p->>'lat', '')::double precision else f.lat end, lng = case when p ? 'lng' then nullif(p->>'lng', '')::double precision else f.lng end,
    pickup_address = coalesce(p->>'pickup_address', f.pickup_address), pincode = coalesce(p->>'pincode', f.pincode), pickup_phone = coalesce(p->>'pickup_phone', f.pickup_phone),
    tagline = left(coalesce(p->>'tagline', f.tagline), 120), cuisines = left(coalesce(p->>'cuisines', f.cuisines), 120), color = coalesce(p->>'color', f.color),
    logo_url = coalesce(p->>'logo_url', f.logo_url), cover_url = coalesce(p->>'cover_url', f.cover_url), app_name = left(coalesce(p->>'app_name', f.app_name), 30),
    payout_upi = coalesce(p->>'payout_upi', f.payout_upi), payout_bank = coalesce(p->>'payout_bank', f.payout_bank), subdomain = coalesce(p->>'subdomain', f.subdomain), updated_at = now()
  where business_id = p_business;
  return public.fd_settings_get(p_business);
end $$;

-- Owner saves their own Razorpay / Cashfree / Porter keys (stored server-side, never shown again in full)
create or replace function public.fd_keys_save(p_business uuid, p_provider text, p_key_id text, p_secret text, p_extra text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.biz_admin(p_business) and not public.is_staff() then raise exception 'Only the owner can add keys'; end if;
  if p_provider not in ('razorpay', 'cashfree', 'porter') then raise exception 'Unknown provider'; end if;
  if coalesce(trim(p_secret), '') = '' and p_provider <> 'porter' then
    delete from public.fd_keys where business_id = p_business and provider = p_provider;
    update public.fd_settings set gateway = 'branditude' where business_id = p_business and gateway = 'own_' || p_provider;
    return;
  end if;
  insert into public.fd_keys (business_id, provider, key_id, key_secret, extra) values (p_business, p_provider, trim(coalesce(p_key_id, '')), trim(coalesce(p_secret, '')), trim(coalesce(p_extra, '')))
  on conflict (business_id, provider) do update set key_id = excluded.key_id, key_secret = excluded.key_secret, extra = excluded.extra, updated_at = now();
end $$;

-- ---------- 6. Customer side: store, quote, place order, my orders, rate ----------
create or replace function public.fd_store(p_sub text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.fd_settings; b public.businesses; ms public.menu_settings; v_owner boolean;
begin
  select * into s from public.fd_settings where subdomain = lower(trim(p_sub)) or custom_domain = lower(trim(p_sub)) limit 1;
  if s.business_id is null then return null; end if;
  select * into b from public.businesses where id = s.business_id;
  select * into ms from public.menu_settings where business_id = b.id;
  v_owner := public.is_member(b.id) or public.is_staff();
  if not public.fd_biz_live(b.id) and not v_owner then
    return jsonb_build_object('name', b.name, 'live', false, 'logo_url', s.logo_url, 'color', s.color);
  end if;
  return jsonb_build_object(
    'id', b.id, 'slug', b.slug, 'name', b.name, 'live', public.fd_biz_live(b.id), 'owner', v_owner, 'phone', b.phone, 'city', b.city,
    'review_link', b.google_review_link, 'subdomain', s.subdomain,
    'tagline', s.tagline, 'cuisines', s.cuisines, 'color', s.color, 'logo_url', s.logo_url, 'cover_url', s.cover_url, 'app_name', s.app_name,
    'play_url', s.play_url, 'appstore_url', s.appstore_url, 'address', s.pickup_address, 'lat', s.lat, 'lng', s.lng,
    'open_now', public.fd_open_now(s), 'accepting', s.accepting, 'open_time', s.open_time, 'close_time', s.close_time, 'closed_days', s.closed_days, 'prep_minutes', s.prep_minutes,
    'min_order', s.min_order, 'delivery_on', s.delivery_on, 'pickup_on', s.pickup_on, 'delivery_by', s.delivery_by, 'radius_km', s.radius_km,
    'fee_base', s.fee_base, 'fee_base_km', s.fee_base_km, 'fee_per_km', s.fee_per_km, 'free_above', s.free_above, 'packaging_fee', s.packaging_fee,
    'cod_on', s.cod_on, 'online_on', s.online_on, 'gateway', s.gateway, 'gst_rate', coalesce(ms.gst_rate, 0), 'gst_inclusive', coalesce(ms.gst_inclusive, false),
    'rating', (select jsonb_build_object('avg', round(avg(rating)::numeric, 1), 'count', count(*)) from public.orders where business_id = b.id and rating is not null),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort, name) from public.menu_categories where business_id = b.id and active), '[]'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'category_id', i.category_id, 'name', i.name, 'description', i.description, 'price', i.price,
               'food_type', i.food_type, 'image_url', i.image_url, 'available', i.available, 'bestseller', i.bestseller) order by i.bestseller desc, i.sort, i.name)
             from public.menu_items i left join public.menu_categories c on c.id = i.category_id where i.business_id = b.id and (c.id is null or c.active)), '[]'),
    'banners', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'subtitle', subtitle, 'image_url', image_url, 'coupon_code', coupon_code) order by sort)
             from public.fd_banners where business_id = b.id and active and (ends_on is null or ends_on >= current_date)), '[]'),
    'coupons', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'title', title, 'kind', kind, 'value', value, 'max_off', max_off, 'min_order', min_order, 'first_order', first_order) order by created_at)
             from public.fd_coupons where business_id = b.id and active and show_on_store and (valid_till is null or valid_till >= current_date) and (max_uses is null or used < max_uses)), '[]'));
end $$;

-- Price an order (also used by fd_place_order, so the customer can never change prices)
-- p: {sub, items:[{id, qty}], mode:'delivery'|'pickup', lat, lng, coupon, pay:'online'|'cod'}
create or replace function public.fd_quote(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.fd_settings; ms public.menu_settings; it public.menu_items; c public.fd_coupons; r record;
  v_sub numeric := 0; v_disc numeric := 0; v_del numeric := 0; v_pack numeric := 0; v_tax numeric := 0; v_conv numeric := 0; v_total numeric; v_km numeric;
  v_lines jsonb := '[]'; v_msg text; v_err text; v_mode text := coalesce(p->>'mode', 'delivery'); v_pay text := coalesce(p->>'pay', 'online'); v_base numeric; v_uid uuid := auth.uid(); v_phone text;
begin
  select * into s from public.fd_settings where subdomain = lower(p->>'sub') or custom_domain = lower(p->>'sub') limit 1;
  if s.business_id is null then raise exception 'Restaurant not found'; end if;
  select * into ms from public.menu_settings where business_id = s.business_id;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Your cart is empty'; end if;
  if jsonb_array_length(p->'items') > 40 then raise exception 'Too many items in one order'; end if;
  for r in select (e->>'id')::uuid id, greatest(1, least(50, coalesce((e->>'qty')::int, 1))) qty from jsonb_array_elements(p->'items') e loop
    select * into it from public.menu_items where id = r.id and business_id = s.business_id;
    if it.id is null then raise exception 'An item in your cart is no longer on the menu'; end if;
    if not it.available then v_err := coalesce(v_err, '"' || it.name || '" just sold out. Remove it to continue.'); end if;
    v_lines := v_lines || jsonb_build_object('id', it.id, 'name', it.name, 'qty', r.qty, 'price', it.price, 'amount', it.price * r.qty, 'food_type', it.food_type);
    v_sub := v_sub + it.price * r.qty;
  end loop;
  if v_mode = 'delivery' then
    if not s.delivery_on then raise exception 'This restaurant is not delivering right now. Choose pickup.'; end if;
    if nullif(p->>'lat', '') is null or s.lat is null then v_km := null;
    else v_km := public.fd_km(s.lat, s.lng, (p->>'lat')::double precision, (p->>'lng')::double precision); end if;
    if v_km is not null and v_km > s.radius_km then v_err := coalesce(v_err, format('Sorry, we deliver up to %s km and you are %s km away. Choose pickup.', s.radius_km, v_km)); end if;
    v_del := s.fee_base + greatest(coalesce(v_km, s.fee_base_km) - s.fee_base_km, 0) * s.fee_per_km;
    v_del := round(v_del);
    if s.free_above is not null and v_sub >= s.free_above then v_del := 0; end if;
    if v_pay = 'cod' and s.delivery_by = 'porter' then v_err := coalesce(v_err, 'Cash on delivery isn''t available with Porter delivery. Pay online or choose pickup.'); end if;
  elsif v_mode = 'pickup' then
    if not s.pickup_on then raise exception 'Pickup is not available here.'; end if;
  else raise exception 'Choose delivery or pickup'; end if;
  if v_pay = 'cod' and not s.cod_on then v_err := coalesce(v_err, 'Cash isn''t accepted here. Please pay online.'); end if;
  if v_pay = 'online' and not s.online_on then v_err := coalesce(v_err, 'Online payment is off. Choose cash.'); end if;
  if v_sub < s.min_order then v_err := coalesce(v_err, format('Minimum order is ₹%s', s.min_order)); end if;
  v_pack := s.packaging_fee;
  if coalesce(trim(p->>'coupon'), '') <> '' then
    select * into c from public.fd_coupons where business_id = s.business_id and code = upper(trim(p->>'coupon'));
    select phone into v_phone from auth.users where id = v_uid;
    if c.id is null or not c.active then v_msg := 'Coupon not valid';
    elsif c.valid_till is not null and c.valid_till < current_date then v_msg := 'Coupon has expired';
    elsif c.max_uses is not null and c.used >= c.max_uses then v_msg := 'Coupon fully used';
    elsif v_sub < c.min_order then v_msg := format('Add items worth ₹%s more to use this coupon', c.min_order - v_sub);
    elsif c.first_order and v_uid is not null and exists (select 1 from public.orders where business_id = s.business_id and customer_user = v_uid and status not in ('cancelled', 'rejected', 'pending_payment')) then v_msg := 'This coupon is for your first order only';
    elsif c.per_customer > 0 and v_uid is not null and (select count(*) from public.orders where business_id = s.business_id and customer_user = v_uid and coupon_code = c.code and status not in ('cancelled', 'rejected', 'pending_payment')) >= c.per_customer then v_msg := 'You have already used this coupon';
    else
      if c.kind = 'free_delivery' then v_disc := v_del;
      elsif c.kind = 'percent' then v_disc := round(v_sub * c.value / 100); if c.max_off is not null then v_disc := least(v_disc, c.max_off); end if;
      else v_disc := least(c.value, v_sub); end if;
      v_msg := 'Coupon applied';
    end if;
  end if;
  v_base := greatest(v_sub - case when c.kind = 'free_delivery' then 0 else v_disc end, 0) + v_pack;
  if coalesce(ms.gst_rate, 0) > 0 then
    if coalesce(ms.gst_inclusive, false) then v_tax := round(v_base - v_base / (1 + ms.gst_rate / 100), 2); else v_tax := round(v_base * ms.gst_rate / 100, 2); end if;
  end if;
  v_total := v_base + case when coalesce(ms.gst_inclusive, false) then 0 else v_tax end + v_del - case when c.kind = 'free_delivery' then v_disc else 0 end;
  if v_pay = 'online' and s.gateway = 'branditude' and s.fee_to_customer then v_conv := round(v_total * public.fd_fee_pct() / 100, 2); end if;
  v_total := round(v_total + v_conv);
  return jsonb_build_object('business_id', s.business_id, 'lines', v_lines, 'subtotal', v_sub, 'discount', v_disc, 'coupon', case when v_disc > 0 then upper(trim(p->>'coupon')) else '' end,
    'coupon_message', v_msg, 'delivery_fee', v_del, 'distance_km', v_km, 'packaging_fee', v_pack, 'tax', v_tax, 'tax_rate', coalesce(ms.gst_rate, 0), 'tax_inclusive', coalesce(ms.gst_inclusive, false),
    'convenience_fee', v_conv, 'total', v_total, 'mode', v_mode, 'pay', v_pay, 'error', v_err, 'open_now', public.fd_open_now(s));
end $$;

-- POS bill for an online order (unpaid until the money comes in), so sales, GST accounts and POS stay in one place
create or replace function public.fd_make_bill(p_order uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare o public.orders; v_no int; v_bill uuid; ms public.menu_settings;
begin
  select * into o from public.orders where id = p_order;
  if o.bill_id is not null then return o.bill_id; end if;
  select * into ms from public.menu_settings where business_id = o.business_id;
  perform pg_advisory_xact_lock(hashtext('pos_bill_no:' || o.business_id));
  select coalesce(max(bill_no), 0) + 1 into v_no from public.pos_bills where business_id = o.business_id;
  insert into public.pos_bills (business_id, bill_no, table_label, kind, customer_name, customer_phone, items, subtotal, discount, service, tax_rate, tax, round_off, total, paid, due, payments, status, note)
  values (o.business_id, v_no, 'Online #' || o.order_no, o.kind, o.customer_name, o.customer_phone,
    coalesce((select jsonb_agg(jsonb_build_object('name', name, 'qty', qty, 'price', price, 'amount', qty * price)) from public.order_items where order_id = o.id), '[]'),
    o.subtotal, o.discount, o.delivery_fee + o.packaging_fee + o.convenience_fee, coalesce(ms.gst_rate, 0), o.tax, 0, o.total, 0, o.total, '[]', 'unpaid',
    'Online order' || case o.delivery_by when 'porter' then ' · Porter delivery' when 'own' then ' · own delivery' else ' · pickup' end)
  returning id into v_bill;
  update public.orders set bill_id = v_bill where id = o.id;
  return v_bill;
end $$;
create or replace function public.fd_bill_paid(p_order uuid, p_mode text) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order;
  if o.bill_id is null then perform public.fd_make_bill(p_order); select * into o from public.orders where id = p_order; end if;
  update public.pos_bills set paid = total, due = 0, status = 'paid', payments = payments || jsonb_build_object('mode', p_mode, 'amount', due, 'at', now()), updated_at = now()
   where id = o.bill_id and status in ('unpaid', 'partial');
end $$;
revoke execute on function public.fd_make_bill(uuid), public.fd_bill_paid(uuid, text) from public, anon, authenticated;

-- Place an order. The customer signs in with their mobile (WhatsApp code), so every order has a verified number.
-- p: fd_quote fields + {address:{name, line, landmark, pincode, lat, lng}, note, name}
create or replace function public.fd_place_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_phone text; qt jsonb; s public.fd_settings; b uuid; v_no int; v_order uuid; v_token text; e jsonb; v_name text;
begin
  if v_uid is null then raise exception 'Sign in with your mobile number to order'; end if;
  select regexp_replace(coalesce(phone, ''), '\D', '', 'g') into v_phone from auth.users where id = v_uid;
  if coalesce(v_phone, '') = '' then select regexp_replace(coalesce(phone, ''), '\D', '', 'g') into v_phone from public.profiles where id = v_uid; end if;
  if coalesce(v_phone, '') = '' then raise exception 'Sign in with your mobile number to order'; end if;
  qt := public.fd_quote(p);
  b := (qt->>'business_id')::uuid;
  select * into s from public.fd_settings where business_id = b;
  if not public.fd_biz_live(b) then raise exception 'This restaurant isn''t taking online orders yet'; end if;
  if not public.fd_open_now(s) then raise exception 'The restaurant is closed right now. Opens at %', to_char(s.open_time, 'HH12:MI am'); end if;
  if qt->>'error' is not null then raise exception '%', qt->>'error'; end if;
  if qt->>'mode' = 'delivery' and (coalesce(trim(p->'address'->>'line'), '') = '' or nullif(p->'address'->>'lat', '') is null) then raise exception 'Add your delivery address and pin your location'; end if;
  if (select count(*) from public.orders where customer_user = v_uid and created_at > now() - interval '10 minutes') >= 5 then raise exception 'Too many orders just now. Please wait a few minutes.'; end if;
  v_name := left(coalesce(nullif(trim(p->>'name'), ''), nullif(trim(p->'address'->>'name'), ''), (select full_name from public.profiles where id = v_uid), 'Customer'), 60);

  v_token := replace(gen_random_uuid()::text, '-', '');
  perform pg_advisory_xact_lock(hashtext('order_no:' || b));
  select coalesce(max(order_no), 0) + 1 into v_no from public.orders where business_id = b and created_at >= date_trunc('day', now());
  insert into public.orders (business_id, order_no, table_label, customer_name, customer_phone, note, token, status, source, kind, customer_user, address, distance_km,
    subtotal, discount, coupon_code, delivery_fee, packaging_fee, tax, convenience_fee, platform_fee, total, item_count, pay_mode, pay_status, gateway, delivery_by, prep_minutes)
  values (b, v_no, case when qt->>'mode' = 'delivery' then 'Delivery' else 'Pickup' end, v_name, v_phone, left(coalesce(p->>'note', ''), 300), v_token,
    case when qt->>'pay' = 'online' then 'pending_payment' else 'new' end, 'online', case when qt->>'mode' = 'delivery' then 'delivery' else 'takeaway' end, v_uid,
    case when qt->>'mode' = 'delivery' then p->'address' end, (qt->>'distance_km')::numeric,
    (qt->>'subtotal')::numeric, (qt->>'discount')::numeric, qt->>'coupon', (qt->>'delivery_fee')::numeric, (qt->>'packaging_fee')::numeric, (qt->>'tax')::numeric, (qt->>'convenience_fee')::numeric,
    case when qt->>'pay' = 'online' and s.gateway = 'branditude' then round((qt->>'total')::numeric * public.fd_fee_pct() / 100, 2) else 0 end,
    (qt->>'total')::numeric, (select coalesce(sum((x->>'qty')::int), 0) from jsonb_array_elements(qt->'lines') x),
    qt->>'pay', case when qt->>'pay' = 'online' then 'pending' else 'cod' end,
    case when qt->>'pay' = 'online' then case s.gateway when 'branditude' then 'branditude_' || coalesce((select value->>'platform_gateway' from public.settings where key = 'food'), 'razorpay') else s.gateway end else '' end,
    case when qt->>'mode' = 'delivery' then s.delivery_by else 'pickup' end, s.prep_minutes)
  returning id into v_order;
  for e in select * from jsonb_array_elements(qt->'lines') loop
    insert into public.order_items (order_id, business_id, item_id, name, price, qty, food_type) values (v_order, b, (e->>'id')::uuid, e->>'name', (e->>'price')::numeric, (e->>'qty')::int, e->>'food_type');
  end loop;
  if qt->>'coupon' <> '' then update public.fd_coupons set used = used + 1 where business_id = b and code = qt->>'coupon'; end if;
  perform public.fd_make_bill(v_order);
  -- customer list (WhatsApp offers, loyalty, broadcasts) of the same business
  insert into public.customers (business_id, name, phone, tags) values (b, v_name, v_phone, array['online'])
  on conflict (business_id, phone) do update set tags = array(select distinct unnest(public.customers.tags || array['online']));
  if p ? 'address' and coalesce((p->>'save_address')::boolean, true) and coalesce(trim(p->'address'->>'line'), '') <> ''
     and not exists (select 1 from public.fd_addresses where user_id = v_uid and line = trim(p->'address'->>'line')) then
    insert into public.fd_addresses (user_id, label, name, line, landmark, pincode, lat, lng)
    values (v_uid, coalesce(nullif(p->'address'->>'label', ''), 'Home'), v_name, trim(p->'address'->>'line'), coalesce(p->'address'->>'landmark', ''), coalesce(p->'address'->>'pincode', ''),
            nullif(p->'address'->>'lat', '')::double precision, nullif(p->'address'->>'lng', '')::double precision);
  end if;
  return jsonb_build_object('id', v_order, 'token', v_token, 'order_no', v_no, 'total', (qt->>'total')::numeric, 'pay', qt->>'pay');
end $$;

-- Payment confirmed by the fd-pay edge function (signature / gateway status checked there)
create or replace function public.fd_mark_paid(p_order uuid, p_gw_order text, p_gw_payment text, p_paise bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  select * into o from public.orders where id = p_order for update;
  if o.id is null then raise exception 'Order not found'; end if;
  if o.pay_status = 'paid' then return jsonb_build_object('ok', true, 'already', true); end if;
  if o.gw_order <> '' and o.gw_order <> p_gw_order then raise exception 'Order does not match'; end if;
  if p_paise <> round(o.total * 100) then raise exception 'Amount does not match'; end if;
  update public.orders set pay_status = 'paid', gw_payment = p_gw_payment, status = case when status = 'pending_payment' then 'new' else status end, updated_at = now() where id = o.id;
  perform public.fd_bill_paid(o.id, 'online');
  -- paid after we had given up on it: the restaurant must decide (it shows as a new order again), money is never lost
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.fd_mark_paid(uuid, text, text, bigint) from public, anon, authenticated;

-- Unpaid online orders are dropped after 30 minutes (bill voided, coupon given back)
create or replace function public.fd_expire_unpaid() returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; o record;
begin
  for o in select * from public.orders where source = 'online' and status = 'pending_payment' and created_at < now() - interval '30 minutes' for update skip locked loop
    update public.orders set status = 'cancelled', pay_status = 'failed', reject_reason = 'Payment not completed', updated_at = now() where id = o.id;
    update public.pos_bills set status = 'void', due = 0, note = note || ' · payment not completed', updated_at = now() where id = o.bill_id and status <> 'void';
    if o.coupon_code <> '' then update public.fd_coupons set used = greatest(used - 1, 0) where business_id = o.business_id and code = o.coupon_code; end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.fd_expire_unpaid() from public, anon, authenticated;

create or replace function public.fd_my_orders(p_sub text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]') from (
    select jsonb_build_object('id', o.id, 'token', o.token, 'order_no', o.order_no, 'status', o.status, 'total', o.total, 'created_at', o.created_at, 'restaurant', b.name, 'sub', s.subdomain,
      'pay_status', o.pay_status, 'rating', o.rating, 'items', (select jsonb_agg(jsonb_build_object('id', i.item_id, 'name', i.name, 'qty', i.qty)) from public.order_items i where i.order_id = o.id)) x
    from public.orders o join public.businesses b on b.id = o.business_id join public.fd_settings s on s.business_id = o.business_id
    where o.customer_user = auth.uid() and o.source = 'online' and (p_sub is null or s.subdomain = p_sub) order by o.created_at desc limit 50) t
$$;

create or replace function public.fd_order(p_id uuid, p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', o.id, 'order_no', o.order_no, 'status', o.status, 'kind', o.kind, 'created_at', o.created_at, 'accepted_at', o.accepted_at, 'done_at', o.done_at,
    'prep_minutes', o.prep_minutes, 'subtotal', o.subtotal, 'discount', o.discount, 'coupon_code', o.coupon_code, 'delivery_fee', o.delivery_fee, 'packaging_fee', o.packaging_fee, 'tax', o.tax,
    'convenience_fee', o.convenience_fee, 'total', o.total, 'pay_mode', o.pay_mode, 'pay_status', o.pay_status, 'gateway', o.gateway, 'delivery_by', o.delivery_by, 'address', o.address,
    'tracking_url', o.tracking_url, 'rider_name', o.rider_name, 'rider_phone', o.rider_phone, 'reject_reason', o.reject_reason, 'rating', o.rating, 'note', o.note,
    'restaurant', b.name, 'restaurant_phone', b.phone, 'review_link', b.google_review_link, 'sub', s.subdomain,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'price', i.price, 'food_type', i.food_type)) from public.order_items i where i.order_id = o.id), '[]'))
  from public.orders o join public.businesses b on b.id = o.business_id left join public.fd_settings s on s.business_id = o.business_id
  where o.id = p_id and (o.token = p_token or o.customer_user = auth.uid() or public.is_member(o.business_id)) and o.source = 'online'
$$;

create or replace function public.fd_rate(p_id uuid, p_stars int, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.orders set rating = greatest(1, least(5, p_stars)), rating_note = left(coalesce(p_note, ''), 300)
   where id = p_id and customer_user = auth.uid() and status in ('delivered', 'served');
  if not found then raise exception 'You can rate after the order is delivered'; end if;
  -- 1–3 stars land in the restaurant's feedback inbox too
  if p_stars <= 3 then
    begin
      insert into public.feedback (business_id, rating, comment, customer_name, customer_phone)
      select business_id, p_stars, coalesce(p_note, '') || ' (online order #' || order_no || ')', customer_name, customer_phone from public.orders where id = p_id;
    exception when others then null; end;
  end if;
end $$;

-- ---------- 7. Restaurant side: move orders ----------
-- p_status: preparing (accept, with p_prep minutes) | rejected | ready | out_for_delivery | delivered | cancelled
create or replace function public.fd_set_status(p_order uuid, p_status text, p_prep int default null, p_reason text default '', p_rider jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.orders; ok boolean;
begin
  select * into o from public.orders where id = p_order for update;
  if o.id is null or o.source <> 'online' then raise exception 'Order not found'; end if;
  if not (public.can_use(o.business_id, 'food_online') or public.can_use(o.business_id, 'menu')) then raise exception 'Not allowed'; end if;
  ok := case p_status
    when 'preparing' then o.status = 'new'
    when 'rejected' then o.status in ('new', 'pending_payment')
    when 'ready' then o.status in ('new', 'preparing')
    when 'out_for_delivery' then o.status in ('preparing', 'ready') and o.kind = 'delivery'
    when 'delivered' then o.status in ('preparing', 'ready', 'out_for_delivery')
    when 'cancelled' then o.status not in ('delivered', 'served', 'cancelled', 'rejected')
    else false end;
  if not ok then raise exception 'Can''t move a % order to %', replace(o.status, '_', ' '), replace(p_status, '_', ' '); end if;
  if p_status = 'cancelled' and not public.biz_admin(o.business_id) and not public.is_staff() then raise exception 'Only the owner can cancel an accepted order'; end if;
  update public.orders set status = p_status, updated_at = now(),
    prep_minutes = case when p_status = 'preparing' then coalesce(p_prep, prep_minutes) else prep_minutes end,
    accepted_at = case when p_status = 'preparing' then now() else accepted_at end,
    done_at = case when p_status in ('delivered', 'rejected', 'cancelled') then now() else done_at end,
    reject_reason = case when p_status in ('rejected', 'cancelled') then left(coalesce(p_reason, ''), 200) else reject_reason end,
    rider_name = coalesce(p_rider->>'name', rider_name), rider_phone = coalesce(p_rider->>'phone', rider_phone),
    pay_status = case when p_status in ('rejected', 'cancelled') and pay_status = 'paid' then 'refund_due' else pay_status end
  where id = o.id;
  if p_status in ('rejected', 'cancelled') then
    update public.pos_bills set status = 'void', due = 0, note = note || ' · ' || p_status, updated_at = now() where id = o.bill_id;
    if o.coupon_code <> '' then update public.fd_coupons set used = greatest(used - 1, 0) where business_id = o.business_id and code = o.coupon_code; end if;
  end if;
  if p_status = 'delivered' and o.pay_mode = 'cod' then perform public.fd_bill_paid(o.id, 'cash'); end if;
  return jsonb_build_object('ok', true, 'status', p_status, 'refund', p_status in ('rejected', 'cancelled') and o.pay_status = 'paid');
end $$;

-- Used by the fd-porter / fd-pay edge functions (service role only)
create or replace function public.fd_update_delivery(p_order uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.orders set porter_order = coalesce(p->>'porter_order', porter_order), porter_status = coalesce(p->>'porter_status', porter_status),
    porter_fare = coalesce((p->>'porter_fare')::numeric, porter_fare), tracking_url = coalesce(p->>'tracking_url', tracking_url),
    rider_name = coalesce(p->>'rider_name', rider_name), rider_phone = coalesce(p->>'rider_phone', rider_phone),
    status = case when p->>'status' = 'out_for_delivery' and status in ('preparing', 'ready') then 'out_for_delivery'
                  when p->>'status' = 'delivered' and status in ('preparing', 'ready', 'out_for_delivery') then 'delivered' else status end,
    done_at = case when p->>'status' = 'delivered' then coalesce(done_at, now()) else done_at end,
    pay_status = coalesce(p->>'pay_status', pay_status), gw_order = coalesce(p->>'gw_order', gw_order), updated_at = now()
  where id = p_order;
end $$;
revoke execute on function public.fd_update_delivery(uuid, jsonb) from public, anon, authenticated;

-- ---------- 8. Money: what we collected for the restaurant and owe them ----------
create or replace function public.fd_money(p_business uuid, p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f date := coalesce(p_from, current_date - 29); t date := coalesce(p_to, current_date);
begin
  if not (public.biz_admin(p_business) or public.has_perm(p_business, 'accounts') or public.is_staff()) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'period', (select jsonb_build_object('orders', count(*), 'sales', coalesce(sum(total), 0), 'online', coalesce(sum(total) filter (where pay_status = 'paid'), 0),
        'cash', coalesce(sum(total) filter (where pay_mode = 'cod'), 0), 'fees', coalesce(sum(platform_fee) filter (where pay_status = 'paid' and gateway like 'branditude%'), 0),
        'avg', coalesce(round(avg(total)), 0), 'rating', round(avg(rating)::numeric, 1), 'delivery', count(*) filter (where kind = 'delivery'), 'pickup', count(*) filter (where kind = 'takeaway'))
      from public.orders where business_id = p_business and source = 'online' and status in ('new', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'served')
        and (created_at at time zone 'Asia/Kolkata')::date between f and t),
    -- all time, our gateway: collected − 4% − refunds owed − payouts made
    'collected', (select coalesce(sum(total), 0) from public.orders where business_id = p_business and source = 'online' and gateway like 'branditude%' and pay_status = 'paid'),
    'fee_total', (select coalesce(sum(platform_fee), 0) from public.orders where business_id = p_business and source = 'online' and gateway like 'branditude%' and pay_status = 'paid'),
    'paid_out', (select coalesce(sum(amount), 0) from public.fd_payouts where business_id = p_business),
    'refund_due', (select coalesce(sum(total), 0) from public.orders where business_id = p_business and source = 'online' and pay_status = 'refund_due'),
    'payouts', coalesce((select jsonb_agg(jsonb_build_object('amount', amount, 'paid_on', paid_on, 'utr', utr, 'note', note) order by paid_on desc) from public.fd_payouts where business_id = p_business), '[]'),
    'top', coalesce((select jsonb_agg(x) from (select jsonb_build_object('name', i.name, 'qty', sum(i.qty), 'amount', sum(i.qty * i.price)) x from public.order_items i join public.orders o on o.id = i.order_id
        where o.business_id = p_business and o.source = 'online' and o.status in ('new', 'preparing', 'ready', 'out_for_delivery', 'delivered', 'served') and (o.created_at at time zone 'Asia/Kolkata')::date between f and t
        group by i.name order by sum(i.qty) desc limit 10) z), '[]'));
end $$;

-- Super admin: what each restaurant is owed (our gateway) and the app build queue
create or replace function public.fd_admin() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'stores', coalesce((select jsonb_agg(x order by x->>'name') from (select jsonb_build_object('business_id', b.id, 'name', b.name, 'status', b.status, 'subdomain', s.subdomain, 'live', s.live,
        'gateway', s.gateway, 'payout_upi', s.payout_upi, 'payout_bank', s.payout_bank, 'setup_paid', b.setup_paid, 'package', p.name,
        'collected', (select coalesce(sum(total), 0) from public.orders where business_id = b.id and source = 'online' and gateway like 'branditude%' and pay_status = 'paid'),
        'fees', (select coalesce(sum(platform_fee), 0) from public.orders where business_id = b.id and source = 'online' and gateway like 'branditude%' and pay_status = 'paid'),
        'paid_out', (select coalesce(sum(amount), 0) from public.fd_payouts where business_id = b.id),
        'refund_due', (select coalesce(sum(total), 0) from public.orders where business_id = b.id and source = 'online' and pay_status = 'refund_due'),
        'orders_30d', (select count(*) from public.orders where business_id = b.id and source = 'online' and created_at > now() - interval '30 days' and status not in ('cancelled', 'rejected', 'pending_payment'))) x
      from public.fd_settings s join public.businesses b on b.id = s.business_id left join public.packages p on p.id = b.package_id) t), '[]'),
    'builds', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('name', b.name, 'subdomain', s.subdomain, 'app_name', s.app_name, 'color', s.color, 'logo_url', s.logo_url) order by x.created_at desc)
      from public.fd_app_builds x join public.businesses b on b.id = x.business_id left join public.fd_settings s on s.business_id = x.business_id), '[]'));
end $$;

-- grants
revoke execute on function public.fd_settings_get(uuid), public.fd_settings_save(uuid, jsonb), public.fd_keys_save(uuid, text, text, text, text),
  public.fd_place_order(jsonb), public.fd_my_orders(text), public.fd_rate(uuid, int, text), public.fd_set_status(uuid, text, int, text, jsonb),
  public.fd_money(uuid, date, date), public.fd_admin() from public, anon;
grant execute on function public.fd_settings_get(uuid), public.fd_settings_save(uuid, jsonb), public.fd_keys_save(uuid, text, text, text, text),
  public.fd_place_order(jsonb), public.fd_my_orders(text), public.fd_rate(uuid, int, text), public.fd_set_status(uuid, text, int, text, jsonb),
  public.fd_money(uuid, date, date), public.fd_admin() to authenticated;
grant execute on function public.fd_store(text), public.fd_quote(jsonb), public.fd_order(uuid, text), public.setup_due(uuid, uuid) to anon, authenticated;

-- ---------- 9. Background jobs (Supabase only; skipped in local tests) ----------
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('fd-expire-unpaid', 'fd-cron-5min');
    perform cron.schedule('fd-expire-unpaid', '*/5 * * * *', 'select public.fd_expire_unpaid()');
    if exists (select 1 from pg_extension where extname = 'pg_net') then
      -- Porter status refresh for live deliveries + dispatch queued app builds
      perform cron.schedule('fd-cron-5min', '*/5 * * * *', $job$
        select net.http_post(url := 'https://dumninwceiqvevndpupc.supabase.co/functions/v1/fd-porter',
          headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.internal_secrets where key = 'cron_secret')),
          body := '{"action":"cron"}'::jsonb, timeout_milliseconds := 30000);
        select net.http_post(url := 'https://dumninwceiqvevndpupc.supabase.co/functions/v1/fd-app-build',
          headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.internal_secrets where key = 'cron_secret')),
          body := '{"action":"cron"}'::jsonb, timeout_milliseconds := 30000);
      $job$);
    end if;
  end if;
end $$;
