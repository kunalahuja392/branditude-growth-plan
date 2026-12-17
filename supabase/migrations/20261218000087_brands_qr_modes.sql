-- 18 Dec 2026 (for Kathmandu Chhol Momos): two brands inside one restaurant, and smarter switching between payment QRs.
--
-- Brands: menu_brands (name + logo). A category belongs to a brand (menu_categories.brand_id; empty = the main brand),
-- so every item in it carries that brand. The POS can filter by brand and the bill prints the logos of the brands on it.
--
-- QR switching (menu_settings):
--   qr_mode 'order'  = first QR in the list whose rules allow the bill (as before; fills QR 1 to its limit, then QR 2…)
--           'rotate' = take turns: the next allowed QR after the one used on the last UPI bill
--           'spread' = the allowed QR that has used the least of its daily limit (or collected least today)
--   qr_pin / qr_pin_until = "use this QR now" from the POS until a time (still only while its rules allow the bill)
create table if not exists public.menu_brands (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 60),
  logo_url    text not null default '',
  tagline     text not null default '',
  sort        int not null default 100,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index if not exists menu_brands_uq on public.menu_brands (business_id, lower(name));
alter table public.menu_brands enable row level security;
drop policy if exists menu_brands_read on public.menu_brands;
drop policy if exists menu_brands_ins on public.menu_brands;
drop policy if exists menu_brands_upd on public.menu_brands;
drop policy if exists menu_brands_del on public.menu_brands;
create policy menu_brands_read on public.menu_brands for select using (public.is_member(business_id) or public.is_staff());
create policy menu_brands_ins on public.menu_brands for insert with check (public.can_use(business_id, 'menu'));
create policy menu_brands_upd on public.menu_brands for update using (public.can_use(business_id, 'menu')) with check (public.can_use(business_id, 'menu'));
create policy menu_brands_del on public.menu_brands for delete using (public.can_use(business_id, 'menu'));

alter table public.menu_categories add column if not exists brand_id uuid references public.menu_brands(id) on delete set null;

-- a category may only point at a brand of the same business
create or replace function public.menu_cat_brand_check() returns trigger language plpgsql set search_path = public as $$
begin
  if new.brand_id is not null and not exists (select 1 from public.menu_brands where id = new.brand_id and business_id = new.business_id) then
    raise exception 'Unknown brand';
  end if;
  return new;
end $$;
drop trigger if exists menu_cat_brand_check on public.menu_categories;
create trigger menu_cat_brand_check before insert or update of brand_id on public.menu_categories for each row execute function public.menu_cat_brand_check();

-- ---------- QR switching ----------
alter table public.menu_settings add column if not exists qr_mode text not null default 'order';
alter table public.menu_settings drop constraint if exists menu_settings_qr_mode_check;
alter table public.menu_settings add constraint menu_settings_qr_mode_check check (qr_mode in ('order', 'rotate', 'spread'));
alter table public.menu_settings add column if not exists qr_pin uuid references public.pay_qrs(id) on delete set null;
alter table public.menu_settings add column if not exists qr_pin_until timestamptz;

create or replace function public.pos_pick_qr(p_business uuid, p_amount numeric) returns jsonb
language plpgsql security definer stable set search_path = public as $$
declare ms public.menu_settings; pick record;
begin
  if not (public.is_member(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  select * into ms from public.menu_settings where business_id = p_business;
  with ok as (
    select p.*, u.day_amt, u.month_amt from public.pay_qrs p join public.pay_qr_used(p_business) u on u.qr_id = p.id
     where p.business_id = p_business and p.active
       and (p.min_bill is null or p_amount >= p.min_bill) and (p.max_bill is null or p_amount <= p.max_bill)
       and (p.daily_cap is null or u.day_amt + p_amount <= p.daily_cap) and (p.monthly_cap is null or u.month_amt + p_amount <= p.monthly_cap)),
  pinned as (select * from ok where ms.qr_pin is not null and id = ms.qr_pin and coalesce(ms.qr_pin_until, now() + interval '1 second') > now()),
  lastq as (select b.qr_id from public.pos_bills b where b.business_id = p_business and b.qr_id is not null and b.status <> 'void' order by b.created_at desc limit 1),
  ranked as (
    select ok.*, case
      when exists (select 1 from pinned) then case when ok.id = (select id from pinned) then 0 else 1 end
      when coalesce(ms.qr_mode, 'order') = 'spread' then 0
      when coalesce(ms.qr_mode, 'order') = 'rotate' then
        case when (select qr_id from lastq) is null then 0
             when (ok.sort, ok.created_at) > (select p2.sort, p2.created_at from public.pay_qrs p2 where p2.id = (select qr_id from lastq)) then 0 else 1 end
      else 0 end as grp
      from ok)
  select * into pick from ranked
   order by grp,
            case when coalesce(ms.qr_mode, 'order') = 'spread' and not exists (select 1 from pinned)
                 then coalesce(day_amt / nullif(daily_cap, 0), day_amt / 1e9) end nulls last,
            sort, created_at
   limit 1;
  if pick.id is null then return null; end if;
  return jsonb_build_object('id', pick.id, 'label', pick.label, 'upi_uri', pick.upi_uri, 'vpa', pick.vpa, 'payee', pick.payee, 'day', pick.day_amt, 'month', pick.month_amt,
                            'pinned', ms.qr_pin is not null and pick.id = ms.qr_pin and coalesce(ms.qr_pin_until, now() + interval '1 second') > now());
end $$;
revoke execute on function public.pos_pick_qr(uuid, numeric) from public, anon;
grant execute on function public.pos_pick_qr(uuid, numeric) to authenticated;
