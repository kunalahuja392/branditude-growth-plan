-- Car orders: an optional car number on the running order, carried to the bill (shown on KOT and bill prints)
alter table public.orders add column if not exists vehicle_no text not null default '' check (length(vehicle_no) <= 20);
alter table public.pos_bills add column if not exists vehicle_no text not null default '' check (length(vehicle_no) <= 20);

create or replace function public.orders_vehicle_to_bill() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.bill_id is not null and coalesce(new.vehicle_no, '') <> '' then
    update public.pos_bills set vehicle_no = new.vehicle_no where id = new.bill_id and vehicle_no = '';
  end if;
  return new;
end $$;
drop trigger if exists orders_vehicle_to_bill on public.orders;
create trigger orders_vehicle_to_bill after update of bill_id, vehicle_no on public.orders
  for each row execute function public.orders_vehicle_to_bill();

-- POS: save the customer (mobile, name) and car number on the running order of a table / ticket (staff can't edit orders directly)
create or replace function public.pos_order_meta(p_business uuid, p_table uuid, p_ref text, p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.can_use(p_business, 'menu') then raise exception 'Not allowed'; end if;
  update public.orders set
    customer_phone = case when p ? 'phone' then left(regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g'), 15) else customer_phone end,
    customer_name  = case when p ? 'name' then left(trim(coalesce(p->>'name', '')), 60) else customer_name end,
    vehicle_no     = case when p ? 'vehicle' then left(upper(trim(coalesce(p->>'vehicle', ''))), 20) else vehicle_no end
  where business_id = p_business and bill_id is null and status not in ('cancelled') and created_at > now() - interval '2 days'
    and ((p_table is not null and table_id = p_table) or (p_ref is not null and pos_ref = p_ref));
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.pos_order_meta(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.pos_order_meta(uuid, uuid, text, jsonb) to authenticated;

-- POS favourites: dishes starred on the billing screen show in a "⭐ Favourites" tab
alter table public.menu_items add column if not exists pos_fav boolean not null default false;
create or replace function public.pos_fav_set(p_item uuid, p_fav boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare b uuid;
begin
  select business_id into b from public.menu_items where id = p_item;
  if b is null or not public.can_use(b, 'menu') then raise exception 'Not allowed'; end if;
  update public.menu_items set pos_fav = coalesce(p_fav, false) where id = p_item;
  return coalesce(p_fav, false);
end $$;
revoke execute on function public.pos_fav_set(uuid, boolean) from public, anon;
grant execute on function public.pos_fav_set(uuid, boolean) to authenticated;
