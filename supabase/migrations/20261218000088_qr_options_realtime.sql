-- 18 Dec 2026 (Kathmandu Chhol Momos list): table QR orders with sizes/add-ons, GST info on the QR menu, brand per category
-- on the QR menu, and live updates (Supabase Realtime) for orders so the POS and kitchen screens change the moment
-- something happens instead of on the next refresh.

-- ---------- QR menu: options, tax info, brands ----------
create or replace function public.public_menu(p_slug text, p_table uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b public.businesses; ms public.menu_settings; t public.dining_tables; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into b from public.businesses where slug = p_slug;
  if b.id is null or not public.biz_open(b.id) or not public.has_module(b.id, 'menu') then return null; end if;
  select * into ms from public.menu_settings where business_id = b.id;
  if p_table is not null then select * into t from public.dining_tables where id = p_table and business_id = b.id and active; end if;
  return jsonb_build_object(
    'name', b.name, 'city', b.city, 'slug', b.slug, 'country_code', coalesce(nullif(b.country_code,''),'91'),
    'ordering_on', coalesce(ms.ordering_on, true), 'show_prices', coalesce(ms.show_prices, true), 'note', coalesce(ms.note, ''),
    'gst_rate', coalesce(ms.gst_rate, 0), 'gst_inclusive', coalesce(ms.gst_inclusive, false), 'service_charge', coalesce(ms.service_charge, 0),
    'table', case when t.id is null then null else jsonb_build_object('id', t.id, 'label', t.label) end,
    'brands', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'logo_url', x.logo_url, 'tagline', x.tagline) order by x.sort, x.name)
                        from public.menu_brands x where x.business_id = b.id and x.active), '[]'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'brand_id', c.brand_id) order by c.sort, c.name)
                            from public.menu_categories c where c.business_id = b.id and c.active), '[]'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'category_id', i.category_id, 'name', i.name, 'description', i.description,
                        'price', case when coalesce(ms.show_prices, true) then i.price else null end, 'food_type', i.food_type, 'image_url', i.image_url,
                        'available', i.available, 'bestseller', i.bestseller, 'options', coalesce(i.options, '[]'::jsonb),
                        'compare_price', case when coalesce(ms.show_prices, true) then i.compare_price end,
                        'special', i.special_until is not null and i.special_until >= v_today,
                        'parts', case when i.combo is not null then (select jsonb_agg(m.name || case when (x->>'qty')::int > 1 then ' × ' || (x->>'qty') else '' end)
                                   from jsonb_array_elements(i.combo) x join public.menu_items m on m.id = (x->>'item_id')::uuid) end) order by i.sort, i.name)
                       from public.menu_items i left join public.menu_categories c on c.id = i.category_id
                       where i.business_id = b.id and (c.id is null or c.active)
                         and (i.combo is null or i.special_until is null or i.special_until >= v_today)), '[]'));
end $$;
grant execute on function public.public_menu(text, uuid) to anon, authenticated;

-- ---------- table QR order: lines may carry options o = [[group, choice], …], priced on the server ----------
create or replace function public.place_order(p_slug text, p_table uuid, p_items jsonb, p_name text default '', p_phone text default '', p_note text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.businesses; ms public.menu_settings; t public.dining_tables; v_order uuid; v_no int; v_token text;
        v_total numeric := 0; v_count int := 0; r record; it public.menu_items; op jsonb;
begin
  select * into b from public.businesses where slug = p_slug;
  if b.id is null or not public.biz_open(b.id) or not public.has_module(b.id, 'menu') then raise exception 'This menu is not available right now'; end if;
  select * into ms from public.menu_settings where business_id = b.id;
  if not coalesce(ms.ordering_on, true) then raise exception 'Ordering from the table is switched off. Please order with the staff.'; end if;
  if p_table is not null then
    select * into t from public.dining_tables where id = p_table and business_id = b.id and active;
    if t.id is null then raise exception 'This table QR is no longer valid. Please ask the staff.'; end if;
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Your order is empty'; end if;
  if jsonb_array_length(p_items) > 40 then raise exception 'Too many items in one order'; end if;
  if (select count(*) from public.orders where business_id = b.id and created_at > now() - interval '1 minute') >= 30
     or (p_table is not null and (select count(*) from public.orders where table_id = p_table and created_at > now() - interval '5 minutes') >= 6) then
    raise exception 'Too many orders just now. Please wait a minute or ask the staff.';
  end if;

  v_token := replace(gen_random_uuid()::text, '-', '');
  select coalesce(max(order_no), 0) + 1 into v_no from public.orders where business_id = b.id and created_at >= date_trunc('day', now());
  insert into public.orders (business_id, order_no, table_id, table_label, customer_name, customer_phone, note, token)
  values (b.id, v_no, t.id, coalesce(t.label, 'Counter'), left(trim(coalesce(p_name,'')), 60), left(regexp_replace(coalesce(p_phone,''), '\D', '', 'g'), 15), left(trim(coalesce(p_note,'')), 300), v_token)
  returning id into v_order;

  for r in select (e->>'id')::uuid as id, greatest(1, least(50, coalesce((e->>'qty')::int, 1))) as qty, coalesce(e->'o', '[]'::jsonb) as o from jsonb_array_elements(p_items) e loop
    select * into it from public.menu_items where id = r.id and business_id = b.id;
    if it.id is null then raise exception 'An item in your order is no longer on the menu'; end if;
    if not it.available then raise exception '"%" just sold out. Please remove it and try again.', it.name; end if;
    op := public.pos_item_opts(it, r.o);
    insert into public.order_items (order_id, business_id, item_id, name, price, qty, food_type, options)
    values (v_order, b.id, it.id, it.name || case when op->>'label' <> '' then ' (' || (op->>'label') || ')' else '' end, (op->>'unit')::numeric, r.qty, it.food_type, op->'opts');
    v_total := v_total + (op->>'unit')::numeric * r.qty; v_count := v_count + r.qty;
  end loop;
  update public.orders set total = v_total, item_count = v_count where id = v_order;
  return jsonb_build_object('id', v_order, 'token', v_token, 'order_no', v_no, 'total', v_total);
end $$;
revoke execute on function public.place_order(text, uuid, jsonb, text, text, text) from public;
grant execute on function public.place_order(text, uuid, jsonb, text, text, text) to anon, authenticated;

-- ---------- live updates ----------
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.orders; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.pos_bills; exception when duplicate_object then null; end;
  end if;
end $$;
