-- 21 Dec 2026 price list.
-- Existing paying customers keep the add-on prices they bought at (Dripin etc.): their renewal doesn't change.
alter table public.businesses add column if not exists addon_price_lock jsonb not null default '{}';
update public.businesses b set addon_price_lock = (
  select coalesce(jsonb_object_agg(m.key, m.addon_price), '{}') from public.modules m where m.key = any(b.addon_modules) and m.addon_price is not null)
where b.status = 'active' and coalesce(array_length(b.addon_modules, 1), 0) > 0 and b.addon_price_lock = '{}';

create or replace function public.addon_bill(b uuid, p_pkg uuid, p_billing text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'keys',   coalesce(jsonb_agg(m.key order by m.sort), '[]'),
    'names',  coalesce(string_agg(m.name, ', ' order by m.sort), ''),
    'amount', coalesce(sum(coalesce((x.addon_price_lock->>m.key)::numeric, m.addon_price) * case when p_billing = 'yearly' then 10 else 1 end), 0))
  from public.businesses x join public.modules m on m.key = any(x.addon_modules) and m.addon_price is not null
  where x.id = b and not (m.key = any(coalesce((select modules from public.packages where id = p_pkg), '{}')))
$$;

-- Old all-in-one plans stay active for the customers on them, but are no longer sold or quoted
alter table public.packages add column if not exists listed boolean not null default true;
update public.packages set listed = false where slug in ('starter', 'growth', 'pro');

-- Single products ₹199
update public.packages set monthly_price = 199, yearly_price = 1990 where slug in ('review-feedback', 'staff-attendance', 'loyalty-card', 'qr-menu-6');
update public.packages set monthly_price = 398, yearly_price = 3980 where slug = 'qr-menu-12';
update public.packages set monthly_price = 597, yearly_price = 5970 where slug = 'qr-menu-18';
update public.packages set monthly_price = 796, yearly_price = 7960 where slug = 'qr-menu-24';
update public.modules set addon_price = 199 where key in ('reviews', 'attendance', 'menu', 'accounting', 'loyalty');

-- FoodieWoodie by Branditude: restaurant & café POS plans
insert into public.packages (slug, name, tagline, monthly_price, yearly_price, setup_fee, discount_percent, categories, modules, features, is_popular, sort, active, kind, listed)
values
 ('fw-pos', 'FoodieWoodie POS', 'Fast billing, KOT and tables for your restaurant', 499, 4990, 0, 0,
  array['cafe-restaurant','bakery-sweets','cloud-kitchen','hotel-homestay'], array['menu','customers'],
  array['POS billing on phone, tablet or PC','KOT printing and kitchen display','Tables, sections and waiter app','QR menu with photos','Bill printing, UPI QR and eBill on WhatsApp','Inventory and recipe stock','Zomato & Swiggy orders entered in one place','Day close and sales reports'], false, 40, true, 'plan', true),
 ('fw-pos-reviews', 'FoodieWoodie POS + Reviews', 'Billing, plus more Google reviews from every table', 649, 6490, 0, 0,
  array['cafe-restaurant','bakery-sweets','cloud-kitchen','hotel-homestay'], array['menu','customers','reviews'],
  array['Everything in FoodieWoodie POS','Review QR on every bill and table','Happy guests go to Google, complaints come to you','Customer list from every bill'], true, 41, true, 'plan', true),
 ('fw-complete', 'FoodieWoodie Complete', 'POS, reviews, loyalty, staff salary and accounts', 1199, 11990, 0, 0,
  array['cafe-restaurant','bakery-sweets','cloud-kitchen','hotel-homestay'], array['menu','customers','reviews','loyalty','attendance','accounting','campaigns'],
  array['Everything in POS + Reviews','Digital loyalty card and rewards','Staff attendance (only at your outlet) and salary','Accounts & GST reports','Birthday and win-back offers on WhatsApp'], false, 42, true, 'plan', true)
on conflict (slug) do update set name = excluded.name, tagline = excluded.tagline, monthly_price = excluded.monthly_price, yearly_price = excluded.yearly_price,
  categories = excluded.categories, modules = excluded.modules, features = excluded.features, is_popular = excluded.is_popular, sort = excluded.sort, active = true, listed = true;

-- Full restaurant app: own website + Android/iOS app + delivery + everything
update public.packages set name = 'FoodieWoodie Full App', monthly_price = 3999, yearly_price = 39990, setup_fee = 29999,
  modules = array['food_online','food_apps','menu','customers','reviews','loyalty','attendance','accounting','campaigns','bulk_whatsapp','seo'],
  tagline = 'Your own website and Android & iPhone app with delivery, plus everything',
  features = array['Your own ordering website and Android & iPhone app','Porter and partner delivery booked in one tap','Everything in FoodieWoodie Complete','Bulk WhatsApp offers to your customers','Google keywords & SEO','Coupons, banners and online payments']
where slug = 'food-app';

insert into public.products (name, description, price, billing, active, sort)
select 'Zomato & Swiggy integration (1 year)', 'Zomato and Swiggy orders in your FoodieWoodie POS with commission reports. ₹4,000 a year.', 4000, 'one_time', true, 5
where not exists (select 1 from public.products where name = 'Zomato & Swiggy integration (1 year)');

-- Interns' quotation: only plans that are on sale
create or replace function public.in_price_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.in_mgr() or public.in_member()) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'packages', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'tagline', tagline, 'monthly', round(monthly_price * (1 - discount_percent / 100), 2),
        'yearly', round(yearly_price * (1 - discount_percent / 100), 2), 'setup', setup_fee, 'features', features) order by sort) from public.packages where active and listed), '[]'),
    'modules', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'blurb', blurb, 'monthly', addon_price) order by sort) from public.modules where active and not coalesce(core, false) and coalesce(addon_price, 0) > 0), '[]'),
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'blurb', description, 'price', price, 'billing', billing) order by sort) from public.products where active), '[]'),
    'gst', coalesce((select (value->>'rate')::numeric from public.settings where key = 'gst'), 0),
    'agency', (select value from public.settings where key = 'agency'));
end $$;
