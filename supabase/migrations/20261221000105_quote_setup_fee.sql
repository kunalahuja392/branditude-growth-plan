-- Quotations include the one-time setup fee of plans that have one (School/Coaching Premium, FoodieWoodie Full App)
create or replace function public.in_quote_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); c public.in_clients; l jsonb; out jsonb := '[]'; sub numeric := 0; disc numeric := 0; disc_base numeric := 0;
  nm text; pr numeric; st numeric; per text; qty int; cp jsonb; gst numeric; tot numeric; q public.in_quotes; pkg uuid;
begin
  if me is null and not mgr then raise exception 'Not allowed'; end if;
  if nullif(p->>'client_id', '') is not null then
    select * into c from public.in_clients where id = (p->>'client_id')::uuid;
    if c.id is null or (not mgr and c.person_id is distinct from me) then raise exception 'Not allowed'; end if;
  end if;
  if nullif(p->>'coupon', '') is not null then cp := public.in_coupon(p->>'coupon'); if not (cp->>'ok')::boolean then raise exception 'This coupon is not valid'; end if; end if;
  for l in select * from jsonb_array_elements(coalesce(p->'lines', '[]')) loop
    qty := greatest(1, least(100, coalesce((l->>'qty')::int, 1))); nm := null; pr := null; pkg := null;
    if l->>'kind' = 'package' then
      select name, case when l->>'billing' = 'yearly' then round(yearly_price * (1 - discount_percent / 100), 2) else round(monthly_price * (1 - discount_percent / 100), 2) end, id
        into nm, pr, pkg from public.packages where id = (l->>'id')::uuid and active;
      per := case when l->>'billing' = 'yearly' then 'per year' else 'per month' end;
    elsif l->>'kind' = 'module' then
      select name, addon_price * case when l->>'billing' = 'yearly' then 10 else 1 end into nm, pr from public.modules where id = (l->>'id')::uuid and active;
      per := case when l->>'billing' = 'yearly' then 'per year' else 'per month' end;
    elsif l->>'kind' = 'product' then
      select name, price, case when billing = 'monthly' then 'per month' else 'one time' end into nm, pr, per from public.products where id = (l->>'id')::uuid and active;
    end if;
    if nm is null then raise exception 'A selected service is no longer on the price list. Refresh and try again.'; end if;
    out := out || jsonb_build_object('kind', l->>'kind', 'id', l->>'id', 'name', nm, 'per', per, 'price', pr, 'qty', qty, 'amount', pr * qty);
    sub := sub + pr * qty;
    -- one-time setup fee of the plan (website, app) goes on the quote as its own line
    if l->>'kind' = 'package' then
      select setup_fee into st from public.packages where id = pkg;
      if coalesce(st, 0) > 0 then
        out := out || jsonb_build_object('kind', 'setup', 'id', l->>'id', 'name', nm || ': one-time setup', 'per', 'one time', 'price', st, 'qty', qty, 'amount', st * qty);
        sub := sub + st * qty;
      end if;
    end if;
    if cp is not null and (l->>'kind' <> 'package' or cp->'package_ids' = 'null'::jsonb or pkg::text in (select jsonb_array_elements_text(cp->'package_ids'))) then disc_base := disc_base + pr * qty; end if;
  end loop;
  if jsonb_array_length(out) = 0 then raise exception 'Choose at least one service'; end if;
  if cp is not null then disc := least(disc_base, case when cp->>'type' = 'percent' then round(disc_base * (cp->>'value')::numeric / 100, 2) else (cp->>'value')::numeric end); end if;
  gst := round((sub - disc) * coalesce((select (value->>'rate')::numeric from public.settings where key = 'gst'), 0), 2);
  tot := round(sub - disc + gst);
  insert into public.in_quotes (client_id, to_name, lines, coupon, subtotal, discount, gst, total, valid_till, note, by_person)
  values (c.id, coalesce(nullif(trim(p->>'to_name'), ''), c.name, ''), out, coalesce(cp->>'code', ''), sub, disc, gst, tot,
          coalesce(nullif(p->>'valid_till', '')::date, public.in_today() + 15), left(coalesce(p->>'note', ''), 1000), me)
  returning * into q;
  if c.id is not null and c.status in ('validated','demo_booked','free_trial','followed_up') then
    update public.in_clients set status = 'quotation', status_at = now() where id = c.id;
    insert into public.in_client_log (client_id, status, note, by_person) values (c.id, 'quotation', 'Quotation #' || q.no || ' · ₹' || q.total, me);
  end if;
  return to_jsonb(q);
end $$;
