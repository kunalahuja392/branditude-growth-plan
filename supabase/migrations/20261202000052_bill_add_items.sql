-- Add snacks to a bill that's already made (e.g. an unpaid bill, customer takes more refreshments). Total, due and LP shares update.
alter table public.gc_items add column if not exists added_later boolean not null default false;

-- recompute a bill's totals from its lines (keeps discount, payments; re-applies tax and rounding)
create or replace function public.gc_bill_recalc(p_bill uuid) returns public.gc_bills
language plpgsql security definer set search_path = public as $$
declare bl public.gc_bills; cf public.gc_settings; sub numeric; game numeric; taxable numeric; vtax numeric; vtotal numeric; rounded numeric; vdue numeric;
        rows jsonb := '[]'; r jsonb; n int; i int := 0; delta numeric; share numeric; acc numeric := 0;
begin
  select * into bl from public.gc_bills where id = p_bill for update;
  cf := public.gc_cfg(bl.business_id);
  sub := round((select coalesce(sum((l->>'amount')::numeric), 0) from jsonb_array_elements(bl.lines) l), 2);
  game := round((select coalesce(sum((l->>'amount')::numeric), 0) from jsonb_array_elements(bl.lines) l where l->>'kind' = 'game'), 2);
  taxable := greatest(sub - bl.discount, 0);
  if cf.tax_inclusive then vtotal := taxable; vtax := round(vtotal - vtotal / (1 + bl.tax_percent / 100), 2);
  else vtax := round(taxable * bl.tax_percent / 100, 2); vtotal := taxable + vtax; end if;
  rounded := case when coalesce(cf.round_to, 1) <= 1 then round(vtotal)
                  when cf.round_mode = 'nearest' then round(round(vtotal, 2) / cf.round_to) * cf.round_to
                  else ceil(round(vtotal, 2) / cf.round_to) * cf.round_to end;
  -- LP bills: the change is shared equally between the players
  if bl.lp is not null and jsonb_array_length(coalesce(bl.lp->'players', '[]')) > 0 then
    n := jsonb_array_length(bl.lp->'players'); delta := rounded - bl.total;
    for r in select * from jsonb_array_elements(bl.lp->'players') loop
      i := i + 1; share := case when i = n then delta - acc else round(delta / n) end; acc := acc + share;
      rows := rows || (r || jsonb_build_object('payable', (r->>'payable')::numeric + share));
    end loop;
    bl.lp := jsonb_set(bl.lp, '{players}', rows);
  end if;
  vdue := greatest(rounded - bl.paid, 0);
  update public.gc_bills set game_amount = game, items_amount = sub - game, subtotal = sub, tax = vtax, round_off = round(rounded - vtotal, 2),
         total = rounded, due = vdue, lp = bl.lp, status = case when vdue <= 0 then 'paid' when bl.paid > 0 then 'partial' else 'unpaid' end
  where id = bl.id returning * into bl;
  return bl;
end $$;
revoke execute on function public.gc_bill_recalc(uuid) from public, anon, authenticated;

create or replace function public.gc_bill_items(p_bill uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bl public.gc_bills;
begin
  select * into bl from public.gc_bills where id = p_bill; if not found then raise exception 'Bill not found'; end if;
  perform public.gc_guard(bl.business_id);
  return jsonb_build_object('bill', public.gc_bill_json(bl), 'is_lp', bl.lp is not null, 'lp_players', '[]'::jsonb,
    'calc', jsonb_build_object('station', jsonb_build_object('name', bl.number || ' · ' || coalesce(nullif(bl.customer_name, ''), 'Walk-in')),
      'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'qty', i.qty, 'price', i.price, 'product_id', i.product_id) order by i.id), '[]')
                from public.gc_items i where i.bill_id = bl.id and i.added_later),
      'items_total', (select coalesce(sum(i.qty * i.price), 0) from public.gc_items i where i.bill_id = bl.id and i.added_later)));
end $$;
revoke execute on function public.gc_bill_items(uuid) from public, anon;
grant execute on function public.gc_bill_items(uuid) to authenticated;

create or replace function public.gc_bill_item_add(p_bill uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bl public.gc_bills; pr public.gc_products; q numeric := greatest(coalesce((p->>'qty')::numeric, 1), 1); nm text; pc numeric; it public.gc_items;
begin
  select * into bl from public.gc_bills where id = p_bill for update; if not found then raise exception 'Bill not found'; end if;
  perform public.gc_guard(bl.business_id);
  if bl.status = 'void' then raise exception 'This bill was cancelled'; end if;
  if nullif(p->>'product_id', '') is not null then
    select * into pr from public.gc_products where id = (p->>'product_id')::uuid and business_id = bl.business_id for update;
    if not found then raise exception 'Item not found'; end if;
    if pr.track_stock and pr.stock < q then raise exception 'Only % % left', pr.stock, pr.name; end if;
    if pr.track_stock then update public.gc_products set stock = stock - q::int where id = pr.id; end if;
    nm := pr.name; pc := pr.price;
  else
    nm := nullif(trim(p->>'name'), ''); pc := coalesce((p->>'price')::numeric, 0);
    if nm is null then raise exception 'Enter the item name'; end if;
  end if;
  insert into public.gc_items (business_id, bill_id, product_id, name, qty, price, added_later) values (bl.business_id, bl.id, pr.id, nm, q, pc, true) returning * into it;
  update public.gc_bills set lines = lines || jsonb_build_object('kind', 'item', 'desc', nm || ' (added later)', 'qty', q, 'rate', pc, 'amount', round(q * pc, 2), 'item_id', it.id) where id = bl.id;
  perform public.gc_bill_recalc(bl.id);
  return public.gc_bill_items(bl.id);
end $$;
revoke execute on function public.gc_bill_item_add(uuid, jsonb) from public, anon;
grant execute on function public.gc_bill_item_add(uuid, jsonb) to authenticated;

create or replace function public.gc_bill_item_remove(p_item bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.gc_items; bl public.gc_bills;
begin
  select * into i from public.gc_items where id = p_item; if not found or not i.added_later then raise exception 'Only items added after billing can be removed here'; end if;
  select * into bl from public.gc_bills where id = i.bill_id for update;
  perform public.gc_guard(bl.business_id);
  if bl.status = 'void' then raise exception 'This bill was cancelled'; end if;
  update public.gc_products set stock = stock + i.qty::int where id = i.product_id and track_stock;
  update public.gc_bills set lines = (select coalesce(jsonb_agg(l), '[]') from jsonb_array_elements(lines) l where coalesce((l->>'item_id')::bigint, 0) <> i.id) where id = bl.id;
  delete from public.gc_items where id = i.id;
  perform public.gc_bill_recalc(bl.id);
  return public.gc_bill_items(bl.id);
end $$;
revoke execute on function public.gc_bill_item_remove(bigint) from public, anon;
grant execute on function public.gc_bill_item_remove(bigint) to authenticated;
