-- =====================================================================================================
-- Food delivery, part 2 (12 Dec 2026): dish options, scheduled orders, WhatsApp order updates, all-restaurants app
--   * menu_items.options: [{n:"Size", min:1, max:1, c:[{n:"Half",p:0},{n:"Full",p:80}]}, {n:"Add-ons", min:0, max:3, c:[…]}]
--     cart lines send o:[[group, choice]…]; fd_quote prices and checks them; order_items.options keeps what was chosen
--   * orders.scheduled_for: order now for later (today or the next days, inside open hours); allowed while closed
--   * WhatsApp (Branditude number, 1 utility credit of the restaurant per message): customer gets confirmed / on the way /
--     ready for pickup / delivered / rejected; the owner gets a new-order alert. Sent by fd-notify from an orders trigger.
--   * fd_market(): every live restaurant that is listed (fd_settings.on_market), for the Zomato-style app at /eat
-- =====================================================================================================

alter table public.menu_items add column if not exists options jsonb not null default '[]';
alter table public.menu_items drop constraint if exists menu_items_options_chk;
alter table public.menu_items add constraint menu_items_options_chk check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) <= 8);
alter table public.order_items add column if not exists options jsonb not null default '[]';
alter table public.orders add column if not exists scheduled_for timestamptz;
create index if not exists orders_scheduled on public.orders (business_id, scheduled_for) where scheduled_for is not null;
alter table public.fd_settings add column if not exists schedule_on boolean not null default true;
alter table public.fd_settings add column if not exists schedule_days int not null default 2 check (schedule_days between 0 and 7);
alter table public.fd_settings add column if not exists wa_updates boolean not null default true;
alter table public.fd_settings add column if not exists wa_owner_alert boolean not null default true;
alter table public.fd_settings add column if not exists owner_phone text not null default '';
alter table public.fd_settings add column if not exists on_market boolean not null default true;

-- open at a given moment (for scheduled orders)
create or replace function public.fd_open_at(s public.fd_settings, t timestamptz) returns boolean
language sql stable as $$
  select not (extract(dow from t at time zone 'Asia/Kolkata')::int = any(s.closed_days)) and (
    case when s.close_time > s.open_time then (t at time zone 'Asia/Kolkata')::time between s.open_time and s.close_time
         else (t at time zone 'Asia/Kolkata')::time >= s.open_time or (t at time zone 'Asia/Kolkata')::time <= s.close_time end)
$$;

create or replace function public.fd_settings_save(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k text; allowed text[] := array['accepting','open_time','close_time','closed_days','prep_minutes','min_order','delivery_on','pickup_on','delivery_by','radius_km',
  'fee_base','fee_base_km','fee_per_km','free_above','packaging_fee','cod_on','online_on','gateway','fee_to_customer','lat','lng','pickup_address','pincode','pickup_phone',
  'tagline','cuisines','color','logo_url','cover_url','app_name','payout_upi','payout_bank','subdomain','schedule_on','schedule_days','wa_updates','wa_owner_alert','owner_phone','on_market'];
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
    payout_upi = coalesce(p->>'payout_upi', f.payout_upi), payout_bank = coalesce(p->>'payout_bank', f.payout_bank), subdomain = coalesce(p->>'subdomain', f.subdomain),
    schedule_on = coalesce((p->>'schedule_on')::boolean, f.schedule_on), schedule_days = coalesce((p->>'schedule_days')::int, f.schedule_days),
    wa_updates = coalesce((p->>'wa_updates')::boolean, f.wa_updates), wa_owner_alert = coalesce((p->>'wa_owner_alert')::boolean, f.wa_owner_alert),
    owner_phone = coalesce(regexp_replace(p->>'owner_phone', '\D', '', 'g'), f.owner_phone), on_market = coalesce((p->>'on_market')::boolean, f.on_market), updated_at = now()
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
    'cod_on', s.cod_on, 'online_on', s.online_on, 'schedule_on', s.schedule_on, 'schedule_days', s.schedule_days, 'on_market', s.on_market, 'now', now(), 'gateway', s.gateway, 'gst_rate', coalesce(ms.gst_rate, 0), 'gst_inclusive', coalesce(ms.gst_inclusive, false),
    'rating', (select jsonb_build_object('avg', round(avg(rating)::numeric, 1), 'count', count(*)) from public.orders where business_id = b.id and rating is not null),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort, name) from public.menu_categories where business_id = b.id and active), '[]'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'category_id', i.category_id, 'name', i.name, 'description', i.description, 'price', i.price,
               'food_type', i.food_type, 'image_url', i.image_url, 'available', i.available, 'bestseller', i.bestseller, 'options', i.options) order by i.bestseller desc, i.sort, i.name)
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

create or replace function public.fd_quote(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare s public.fd_settings; ms public.menu_settings; it public.menu_items; c public.fd_coupons; r record;
  v_unit numeric; v_label text; v_opts jsonb; g jsonb; v_pick jsonb; v_n int; gi int; ci int; v_when timestamptz; v_err2 text;
  v_sub numeric := 0; v_disc numeric := 0; v_del numeric := 0; v_pack numeric := 0; v_tax numeric := 0; v_conv numeric := 0; v_total numeric; v_km numeric;
  v_lines jsonb := '[]'; v_msg text; v_err text; v_mode text := coalesce(p->>'mode', 'delivery'); v_pay text := coalesce(p->>'pay', 'online'); v_base numeric; v_uid uuid := auth.uid(); v_phone text;
begin
  select * into s from public.fd_settings where subdomain = lower(p->>'sub') or custom_domain = lower(p->>'sub') limit 1;
  if s.business_id is null then raise exception 'Restaurant not found'; end if;
  select * into ms from public.menu_settings where business_id = s.business_id;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Your cart is empty'; end if;
  if jsonb_array_length(p->'items') > 40 then raise exception 'Too many items in one order'; end if;
  for r in select (e->>'id')::uuid id, greatest(1, least(50, coalesce((e->>'qty')::int, 1))) qty, coalesce(e->'o', '[]'::jsonb) o from jsonb_array_elements(p->'items') e loop
    select * into it from public.menu_items where id = r.id and business_id = s.business_id;
    if it.id is null then raise exception 'An item in your cart is no longer on the menu'; end if;
    if not it.available then v_err := coalesce(v_err, '"' || it.name || '" just sold out. Remove it to continue.'); end if;
    -- dish options: o = [[group index, choice index], ...]; priced and checked here, never trusted from the phone
    v_unit := it.price; v_label := ''; v_opts := '[]';
    if jsonb_typeof(r.o) <> 'array' then r.o := '[]'; end if;
    for gi in 0 .. coalesce(jsonb_array_length(it.options), 0) - 1 loop
      g := it.options->gi;
      select coalesce(jsonb_agg(x), '[]') into v_pick from jsonb_array_elements(r.o) x where (x->>0)::int = gi;
      v_n := jsonb_array_length(v_pick);
      if v_n < coalesce((g->>'min')::int, 0) then raise exception 'Choose % for "%"', lower(g->>'n'), it.name; end if;
      if v_n > coalesce((g->>'max')::int, 1) then raise exception 'Too many choices in % for "%"', lower(g->>'n'), it.name; end if;
      for ci in select distinct (x->>1)::int from jsonb_array_elements(v_pick) x loop
        if g->'c'->ci is null then raise exception 'An option for "%" changed. Add it again.', it.name; end if;
        v_unit := v_unit + coalesce((g->'c'->ci->>'p')::numeric, 0);
        v_label := v_label || case when v_label = '' then '' else ', ' end || (g->'c'->ci->>'n');
        v_opts := v_opts || jsonb_build_object('g', g->>'n', 'c', g->'c'->ci->>'n', 'p', coalesce((g->'c'->ci->>'p')::numeric, 0));
      end loop;
    end loop;
    if exists (select 1 from jsonb_array_elements(r.o) x where (x->>0)::int >= coalesce(jsonb_array_length(it.options), 0)) then raise exception 'An option for "%" changed. Add it again.', it.name; end if;
    v_lines := v_lines || jsonb_build_object('id', it.id, 'name', it.name || case when v_label <> '' then ' (' || v_label || ')' else '' end, 'qty', r.qty, 'price', v_unit,
      'amount', v_unit * r.qty, 'food_type', it.food_type, 'options', v_opts, 'o', r.o);
    v_sub := v_sub + v_unit * r.qty;
  end loop;
  -- scheduled order: p.when (ISO time) at least prep + 15 minutes ahead, within the days allowed and inside open hours
  if nullif(p->>'when', '') is not null then
    v_when := (p->>'when')::timestamptz;
    if not s.schedule_on then v_err := coalesce(v_err, 'This restaurant takes orders for now only.');
    elsif v_when < now() + make_interval(mins => s.prep_minutes + 15) then v_err := coalesce(v_err, 'Pick a later time.');
    elsif v_when > now() + make_interval(days => s.schedule_days) then v_err := coalesce(v_err, format('You can order up to %s days ahead.', s.schedule_days));
    elsif not public.fd_open_at(s, v_when) then v_err := coalesce(v_err, 'The restaurant is closed at that time. Pick another time.'); end if;
  end if;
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
    'convenience_fee', v_conv, 'total', v_total, 'mode', v_mode, 'pay', v_pay, 'error', v_err, 'open_now', public.fd_open_now(s), 'when', v_when);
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
  if qt->>'when' is null and not public.fd_open_now(s) then raise exception 'The restaurant is closed right now. Opens at %. You can schedule your order for later.', to_char(s.open_time, 'HH12:MI am'); end if;
  if qt->>'error' is not null then raise exception '%', qt->>'error'; end if;
  if qt->>'mode' = 'delivery' and (coalesce(trim(p->'address'->>'line'), '') = '' or nullif(p->'address'->>'lat', '') is null) then raise exception 'Add your delivery address and pin your location'; end if;
  if (select count(*) from public.orders where customer_user = v_uid and created_at > now() - interval '10 minutes') >= 5 then raise exception 'Too many orders just now. Please wait a few minutes.'; end if;
  v_name := left(coalesce(nullif(trim(p->>'name'), ''), nullif(trim(p->'address'->>'name'), ''), (select full_name from public.profiles where id = v_uid), 'Customer'), 60);

  v_token := replace(gen_random_uuid()::text, '-', '');
  perform pg_advisory_xact_lock(hashtext('order_no:' || b));
  select coalesce(max(order_no), 0) + 1 into v_no from public.orders where business_id = b and created_at >= date_trunc('day', now());
  insert into public.orders (business_id, order_no, table_label, customer_name, customer_phone, note, token, status, source, kind, customer_user, address, distance_km, scheduled_for,
    subtotal, discount, coupon_code, delivery_fee, packaging_fee, tax, convenience_fee, platform_fee, total, item_count, pay_mode, pay_status, gateway, delivery_by, prep_minutes)
  values (b, v_no, case when qt->>'mode' = 'delivery' then 'Delivery' else 'Pickup' end
      || coalesce(' · ' || to_char((qt->>'when')::timestamptz at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am'), ''), v_name, v_phone, left(coalesce(p->>'note', ''), 300), v_token,
    case when qt->>'pay' = 'online' then 'pending_payment' else 'new' end, 'online', case when qt->>'mode' = 'delivery' then 'delivery' else 'takeaway' end, v_uid,
    case when qt->>'mode' = 'delivery' then p->'address' end, (qt->>'distance_km')::numeric, (qt->>'when')::timestamptz,
    (qt->>'subtotal')::numeric, (qt->>'discount')::numeric, qt->>'coupon', (qt->>'delivery_fee')::numeric, (qt->>'packaging_fee')::numeric, (qt->>'tax')::numeric, (qt->>'convenience_fee')::numeric,
    case when qt->>'pay' = 'online' and s.gateway = 'branditude' then round((qt->>'total')::numeric * public.fd_fee_pct() / 100, 2) else 0 end,
    (qt->>'total')::numeric, (select coalesce(sum((x->>'qty')::int), 0) from jsonb_array_elements(qt->'lines') x),
    qt->>'pay', case when qt->>'pay' = 'online' then 'pending' else 'cod' end,
    case when qt->>'pay' = 'online' then case s.gateway when 'branditude' then 'branditude_' || coalesce((select value->>'platform_gateway' from public.settings where key = 'food'), 'razorpay') else s.gateway end else '' end,
    case when qt->>'mode' = 'delivery' then s.delivery_by else 'pickup' end, s.prep_minutes)
  returning id into v_order;
  for e in select * from jsonb_array_elements(qt->'lines') loop
    insert into public.order_items (order_id, business_id, item_id, name, price, qty, food_type, options) values (v_order, b, (e->>'id')::uuid, e->>'name', (e->>'price')::numeric, (e->>'qty')::int, e->>'food_type', coalesce(e->'options', '[]'));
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
  return jsonb_build_object('id', v_order, 'token', v_token, 'order_no', v_no, 'total', (qt->>'total')::numeric, 'pay', qt->>'pay', 'when', qt->>'when');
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
    'prep_minutes', o.prep_minutes, 'scheduled_for', o.scheduled_for, 'subtotal', o.subtotal, 'discount', o.discount, 'coupon_code', o.coupon_code, 'delivery_fee', o.delivery_fee, 'packaging_fee', o.packaging_fee, 'tax', o.tax,
    'convenience_fee', o.convenience_fee, 'total', o.total, 'pay_mode', o.pay_mode, 'pay_status', o.pay_status, 'gateway', o.gateway, 'delivery_by', o.delivery_by, 'address', o.address,
    'tracking_url', o.tracking_url, 'rider_name', o.rider_name, 'rider_phone', o.rider_phone, 'reject_reason', o.reject_reason, 'rating', o.rating, 'note', o.note,
    'restaurant', b.name, 'restaurant_phone', b.phone, 'review_link', b.google_review_link, 'sub', s.subdomain,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'price', i.price, 'food_type', i.food_type)) from public.order_items i where i.order_id = o.id), '[]'))
  from public.orders o join public.businesses b on b.id = o.business_id left join public.fd_settings s on s.business_id = o.business_id
  where o.id = p_id and (o.token = p_token or o.customer_user = auth.uid() or public.is_member(o.business_id)) and o.source = 'online'
$$;

create or replace function public.fd_my_orders(p_sub text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]') from (
    select jsonb_build_object('id', o.id, 'token', o.token, 'order_no', o.order_no, 'status', o.status, 'total', o.total, 'created_at', o.created_at, 'restaurant', b.name, 'sub', s.subdomain,
      'pay_status', o.pay_status, 'rating', o.rating, 'scheduled_for', o.scheduled_for, 'items', (select jsonb_agg(jsonb_build_object('id', i.item_id, 'name', i.name, 'qty', i.qty, 'options', i.options)) from public.order_items i where i.order_id = o.id)) x
    from public.orders o join public.businesses b on b.id = o.business_id join public.fd_settings s on s.business_id = o.business_id
    where o.customer_user = auth.uid() and o.source = 'online' and (p_sub is null or s.subdomain = p_sub) order by o.created_at desc limit 50) t
$$;

-- ---------- WhatsApp order updates ----------
insert into public.wa_templates (name, language, category, title, body_preview, params, sample, credits_per_message, active, status)
select * from (values
  ('fd_order_update', 'en', 'utility', 'Online order update to the customer',
   'Hi {{1}}, your order #{{2}} from {{3}}: {{4}}. See your order here: {{5}}',
   array['Order number','Restaurant','Status','Order link'],
   array['12','Spice Hub','confirmed and being prepared, ready by about 8:40 pm','https://fooddeliveryapp.branditudeglobal.com/r/spice-hub#track=1a2b3c'], 1, true, 'pending'),
  ('fd_new_order', 'en', 'utility', 'New online order alert to the restaurant',
   'Hi {{1}}, new online order #{{2}} at {{3}}: {{4}}, {{5}}. Open your orders to accept it: {{6}}',
   array['Order number','Restaurant','Items','Amount and type','Orders link'],
   array['12','Spice Hub','2 x Chicken Biryani, 1 x Paneer Roll','₹639 delivery, cash','https://scale.branditudeglobal.com/app.html#fdorders'], 1, true, 'pending')
) v(name, language, category, title, body_preview, params, sample, credits_per_message, active, status)
where not exists (select 1 from public.wa_templates t where t.name = v.name);

create table if not exists public.fd_wa_log (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id    uuid not null references public.orders(id) on delete cascade,
  event       text not null,
  phone       text not null default '',
  status      text not null,           -- sent | skipped | failed
  error       text,
  credits     int not null default 0,
  wa_message_id text,
  created_at  timestamptz not null default now()
);
create unique index if not exists fd_wa_log_once on public.fd_wa_log (order_id, event) where status = 'sent';
alter table public.fd_wa_log enable row level security;
drop policy if exists fdw_read on public.fd_wa_log; create policy fdw_read on public.fd_wa_log for select using (public.is_member(business_id) or public.is_staff());
grant select on public.fd_wa_log to authenticated;

-- What to send for one order event (used by fd-notify; service role only)
create or replace function public.fd_wa_payload(p_order uuid, p_event text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o public.orders; s public.fd_settings; b public.businesses; site jsonb := (select value from public.settings where key = 'food'); v_link text; v_txt text; v_eta text; v_items text;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or o.source <> 'online' then return jsonb_build_object('skip', 'Not an online order'); end if;
  select * into s from public.fd_settings where business_id = o.business_id;
  select * into b from public.businesses where id = o.business_id;
  v_link := rtrim(coalesce(site->>'site_url', 'https://fooddeliveryapp.branditudeglobal.com'), '/') || '/r/' || s.subdomain || '#track=' || o.id || '.' || o.token;
  if p_event = 'new_order' then
    if not s.wa_owner_alert then return jsonb_build_object('skip', 'Owner alerts are off'); end if;
    select string_agg(i.qty || ' x ' || i.name, ', ') into v_items from public.order_items i where i.order_id = o.id;
    return jsonb_build_object('template', 'fd_new_order', 'phone', regexp_replace(coalesce(nullif(s.owner_phone, ''), b.phone, ''), '\D', '', 'g'), 'name', 'there',
      'params', jsonb_build_array(o.order_no::text, b.name, left(coalesce(v_items, ''), 300),
        '₹' || trim(to_char(o.total, 'FM99,99,990')) || ' ' || case when o.kind = 'delivery' then 'delivery' else 'pickup' end || ', ' || case when o.pay_status = 'paid' then 'paid online' else 'cash' end
          || coalesce(', for ' || to_char(o.scheduled_for at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am'), ''),
        'https://scale.branditudeglobal.com/app.html#fdorders'));
  end if;
  if not s.wa_updates then return jsonb_build_object('skip', 'Customer updates are off'); end if;
  v_eta := to_char((coalesce(greatest(o.scheduled_for, o.accepted_at + make_interval(mins => coalesce(o.prep_minutes, s.prep_minutes))), o.accepted_at + make_interval(mins => coalesce(o.prep_minutes, s.prep_minutes)))
           + case when o.kind = 'delivery' then interval '20 minutes' else interval '0' end) at time zone 'Asia/Kolkata', 'HH12:MI am');
  v_txt := case p_event
    when 'accepted' then 'confirmed and being prepared' || case when o.scheduled_for is not null then ', for ' || to_char(o.scheduled_for at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am') else coalesce(', ' || case when o.kind = 'delivery' then 'arriving' else 'ready' end || ' by about ' || v_eta, '') end
    when 'ready' then 'ready for pickup'
    when 'out_for_delivery' then 'on the way' || coalesce(' with ' || nullif(o.rider_name, ''), '')
    when 'delivered' then case when o.kind = 'delivery' then 'delivered. Enjoy your meal' else 'picked up. Enjoy your meal' end
    when 'rejected' then 'could not be accepted' || coalesce(' (' || nullif(o.reject_reason, '') || ')', '') || case when o.pay_status in ('refund_due', 'refunded') then '. Your money will be refunded' else '' end
    when 'cancelled' then 'cancelled' || coalesce(' (' || nullif(o.reject_reason, '') || ')', '') || case when o.pay_status in ('refund_due', 'refunded') then '. Your money will be refunded' else '' end
    else null end;
  if v_txt is null then return jsonb_build_object('skip', 'No message for this step'); end if;
  return jsonb_build_object('template', 'fd_order_update', 'phone', o.customer_phone, 'name', o.customer_name, 'params', jsonb_build_array(o.order_no::text, b.name, v_txt, v_link));
end $$;
revoke execute on function public.fd_wa_payload(uuid, text) from public, anon, authenticated;

-- Trigger: each status change of an online order asks fd-notify to send the right message (needs pg_net; skipped elsewhere)
create or replace function public.fd_order_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare ev text[] := '{}'; e text;
begin
  if new.source <> 'online' then return new; end if;
  if tg_op = 'INSERT' then
    if new.status = 'new' then ev := array['new_order']; end if;
  elsif new.status is distinct from old.status then
    ev := case new.status
      when 'new' then array['new_order']                          -- paid online
      when 'preparing' then array['accepted']
      when 'ready' then case when new.kind = 'delivery' then '{}'::text[] else array['ready'] end
      when 'out_for_delivery' then array['out_for_delivery']
      when 'delivered' then array['delivered']
      when 'rejected' then array['rejected']
      when 'cancelled' then case when old.status = 'pending_payment' then '{}'::text[] else array['cancelled'] end
      else '{}'::text[] end;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_net') then
    foreach e in array ev loop
      perform net.http_post(url := 'https://dumninwceiqvevndpupc.supabase.co/functions/v1/fd-notify',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.internal_secrets where key = 'cron_secret')),
        body := jsonb_build_object('order_id', new.id, 'event', e), timeout_milliseconds := 20000);
    end loop;
  end if;
  return new;
exception when others then return new;   -- a message must never block an order
end $$;
drop trigger if exists orders_fd_notify on public.orders;
create trigger orders_fd_notify after insert or update of status on public.orders for each row execute function public.fd_order_notify();

-- ---------- All-restaurants app (/eat) ----------
-- p: {lat, lng, q}  → listed live restaurants, nearest and open first; q matches restaurant, cuisine or dish
create or replace function public.fd_market(p jsonb default '{}') returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by (x->>'open_now')::boolean desc, (x->>'deliverable')::boolean desc, (x->>'km')::numeric nulls last, x->>'name'), '[]') from (
    select jsonb_build_object('sub', s.subdomain, 'name', b.name, 'city', b.city, 'cuisines', s.cuisines, 'tagline', s.tagline, 'logo_url', s.logo_url, 'cover_url', s.cover_url, 'color', s.color,
      'open_now', public.fd_open_now(s), 'schedule_on', s.schedule_on, 'prep_minutes', s.prep_minutes, 'delivery_on', s.delivery_on, 'pickup_on', s.pickup_on,
      'km', km.v, 'deliverable', s.delivery_on and (km.v is null or km.v <= s.radius_km), 'fee_base', s.fee_base, 'free_above', s.free_above, 'min_order', s.min_order,
      'rating', (select jsonb_build_object('avg', round(avg(rating)::numeric, 1), 'count', count(*)) from public.orders where business_id = b.id and rating is not null),
      'pure_veg', not exists (select 1 from public.menu_items where business_id = b.id and food_type <> 'veg'),
      'offer', (select case c.kind when 'percent' then trim(to_char(c.value, 'FM990')) || '% OFF' || coalesce(' up to ₹' || trim(to_char(c.max_off, 'FM99990')), '') when 'flat' then '₹' || trim(to_char(c.value, 'FM99990')) || ' OFF' else 'FREE DELIVERY' end
                || case when c.min_order > 0 then ' above ₹' || trim(to_char(c.min_order, 'FM99990')) else '' end
                from public.fd_coupons c where c.business_id = b.id and c.active and c.show_on_store and (c.valid_till is null or c.valid_till >= current_date) and (c.max_uses is null or c.used < c.max_uses) order by c.value desc limit 1),
      'dishes', case when coalesce(trim(p->>'q'), '') <> '' then (select jsonb_agg(d) from (select jsonb_build_object('name', i.name, 'price', i.price, 'food_type', i.food_type) d from public.menu_items i
                where i.business_id = b.id and i.available and i.name ilike '%' || trim(p->>'q') || '%' order by i.bestseller desc, i.price limit 3) z) end) x
    from public.fd_settings s join public.businesses b on b.id = s.business_id
    cross join lateral (select case when nullif(p->>'lat', '') is not null and s.lat is not null then public.fd_km(s.lat, s.lng, (p->>'lat')::double precision, (p->>'lng')::double precision) end v) km
    where s.on_market and public.fd_biz_live(b.id)
      and (coalesce(trim(p->>'q'), '') = '' or b.name ilike '%' || trim(p->>'q') || '%' or s.cuisines ilike '%' || trim(p->>'q') || '%'
           or exists (select 1 from public.menu_items i where i.business_id = b.id and i.available and i.name ilike '%' || trim(p->>'q') || '%'))
      and (km.v is null or km.v <= greatest(s.radius_km, 15))
    limit 100) t
$$;
grant execute on function public.fd_market(jsonb) to anon, authenticated;
