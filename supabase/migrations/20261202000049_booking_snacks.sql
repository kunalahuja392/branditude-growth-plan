-- Snacks taken before a booked game starts: held on the booking, moved onto the game when it starts.
alter table public.gc_items add column if not exists booking_id uuid references public.gc_bookings(id) on delete cascade;
create index if not exists gc_items_bk on public.gc_items (booking_id) where booking_id is not null;

create or replace function public.gc_booking_items(p_booking uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.gc_bookings;
begin
  select * into k from public.gc_bookings where id = p_booking; if not found then raise exception 'Booking not found'; end if;
  perform public.gc_guard(k.business_id);
  return jsonb_build_object('booking_id', k.id, 'is_lp', false, 'lp_players', '[]'::jsonb,
    'calc', jsonb_build_object('station', jsonb_build_object('name', k.customer_name),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'qty', i.qty, 'price', i.price, 'assigned_to', i.assigned_to, 'product_id', i.product_id) order by i.id), '[]')
                from public.gc_items i where i.booking_id = k.id and i.session_id is null and i.bill_id is null),
      'items_total', (select coalesce(sum(i.qty * i.price), 0) from public.gc_items i where i.booking_id = k.id and i.session_id is null and i.bill_id is null)));
end $$;
revoke execute on function public.gc_booking_items(uuid) from public, anon;
grant execute on function public.gc_booking_items(uuid) to authenticated;

create or replace function public.gc_booking_item_add(p_booking uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.gc_bookings; pr public.gc_products; q numeric := greatest(coalesce((p->>'qty')::numeric, 1), 1); nm text; pc numeric;
begin
  select * into k from public.gc_bookings where id = p_booking; if not found then raise exception 'Booking not found'; end if;
  perform public.gc_guard(k.business_id);
  if k.status not in ('pending','confirmed') then raise exception 'This booking is already %', replace(k.status, '_', '-'); end if;
  if nullif(p->>'product_id', '') is not null then
    select * into pr from public.gc_products where id = (p->>'product_id')::uuid and business_id = k.business_id for update;
    if not found then raise exception 'Item not found'; end if;
    if pr.track_stock and pr.stock < q then raise exception 'Only % % left', pr.stock, pr.name; end if;
    if pr.track_stock then update public.gc_products set stock = stock - q::int where id = pr.id; end if;
    nm := pr.name; pc := pr.price;
  else
    nm := nullif(trim(p->>'name'), ''); pc := coalesce((p->>'price')::numeric, 0);
    if nm is null then raise exception 'Enter the item name'; end if;
  end if;
  insert into public.gc_items (business_id, booking_id, product_id, name, qty, price) values (k.business_id, k.id, pr.id, nm, q, pc);
  return public.gc_booking_items(k.id);
end $$;
revoke execute on function public.gc_booking_item_add(uuid, jsonb) from public, anon;
grant execute on function public.gc_booking_item_add(uuid, jsonb) to authenticated;

create or replace function public.gc_booking_item_remove(p_item bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.gc_items; k public.gc_bookings;
begin
  select * into i from public.gc_items where id = p_item; if not found or i.booking_id is null or i.session_id is not null then raise exception 'Item not found'; end if;
  select * into k from public.gc_bookings where id = i.booking_id;
  perform public.gc_guard(k.business_id);
  update public.gc_products set stock = stock + i.qty::int where id = i.product_id and track_stock;
  delete from public.gc_items where id = i.id;
  return public.gc_booking_items(k.id);
end $$;
revoke execute on function public.gc_booking_item_remove(bigint) from public, anon;
grant execute on function public.gc_booking_item_remove(bigint) to authenticated;

-- when the booking's game starts, its snacks move onto the game (shown under the timer, billed with it)
create or replace function public.gc_session_take_booking_items() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.booking_id is not null then
    update public.gc_items set session_id = new.id where booking_id = new.booking_id and session_id is null and bill_id is null;
  end if;
  return new;
end $$;
revoke execute on function public.gc_session_take_booking_items() from public, anon, authenticated;
drop trigger if exists gc_session_take_booking_items on public.gc_sessions;
create trigger gc_session_take_booking_items after insert on public.gc_sessions for each row execute function public.gc_session_take_booking_items();

-- a booking with snacks still on it can't be cancelled or marked no-show (remove the snacks first, which puts them back in stock)
create or replace function public.gc_booking_items_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if new.status in ('cancelled','no_show') and old.status is distinct from new.status
     and exists (select 1 from public.gc_items where booking_id = new.id and session_id is null and bill_id is null) then
    raise exception 'This booking has snacks on it. Start the game, or remove the snacks first.';
  end if;
  return new;
end $$;
revoke execute on function public.gc_booking_items_guard() from public, anon, authenticated;
drop trigger if exists gc_booking_items_guard on public.gc_bookings;
create trigger gc_booking_items_guard before update on public.gc_bookings for each row execute function public.gc_booking_items_guard();
