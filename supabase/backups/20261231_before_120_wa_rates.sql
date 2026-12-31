-- Live functions before migration 120 (31 Dec 2026)
CREATE OR REPLACE FUNCTION public.create_order(p_business uuid, p_kind text, p_ref uuid, p_billing text DEFAULT 'monthly'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_amount numeric; v_desc text; v_meta jsonb; v_gst numeric; v_id uuid; r record; v_cat uuid; v_bill text; v_pkgmods text[]; v_add jsonb;
begin
  if not public.is_member(p_business) then raise exception 'Not allowed'; end if;
  select category_id, billing, (select modules from public.packages where id = x.package_id) into v_cat, v_bill, v_pkgmods
    from public.businesses x where id = p_business;
  if p_kind = 'wa_credits' then
    select * into r from public.wa_credit_packs where id = p_ref and active; if not found then raise exception 'Pack not available'; end if;
    v_amount := r.price; v_desc := 'WhatsApp credits: ' || r.name || ' (' || r.credits || ' messages)'; v_meta := jsonb_build_object('pack_id', r.id, 'credits', r.credits);
  elsif p_kind = 'product' then
    select * into r from public.products p where id = p_ref and active
      and (not exists (select 1 from public.product_categories x where x.product_id = p.id) or exists (select 1 from public.product_categories x where x.product_id = p.id and x.category_id = v_cat));
    if not found then raise exception 'Service not available for your category'; end if;
    v_amount := r.price; v_desc := r.name; v_meta := jsonb_build_object('product_id', r.id);
  elsif p_kind = 'module' then
    select * into r from public.modules where id = p_ref and active and not core and addon_price is not null;
    if not found then raise exception 'This add-on is not available'; end if;
    if r.key = any(coalesce(v_pkgmods, '{}')) then raise exception 'Your plan already includes %', r.name; end if;
    if exists (select 1 from public.payments where business_id = p_business and kind = 'module' and status = 'pending' and meta->>'module' = r.key) then
      raise exception 'You already have a payment waiting for %', r.name; end if;
    v_bill := coalesce(v_bill, 'monthly');
    v_amount := r.addon_price * case when v_bill = 'yearly' then 10 else 1 end;
    v_desc := 'Add-on: ' || r.name || ' (' || case when v_bill = 'yearly' then '1 year' else '1 month' end || ')';
    v_meta := jsonb_build_object('module', r.key, 'billing', v_bill);
    if v_amount = 0 then   -- free add-on: switch it on now, nothing to pay
      update public.businesses set addon_modules = array(select distinct unnest(coalesce(addon_modules, '{}') || array[r.key])) where id = p_business;
      return jsonb_build_object('free', true, 'module', r.key, 'description', v_desc, 'amount', 0, 'gst', 0, 'total', 0);
    end if;
  elsif p_kind = 'subscription' then
    v_amount := public.package_price(p_ref, coalesce(p_billing,'monthly')); if v_amount is null then raise exception 'Plan not available'; end if;
    v_add := public.addon_bill(p_business, p_ref, coalesce(p_billing,'monthly'));
    select 'Plan: ' || name || ' (' || coalesce(p_billing,'monthly') || ')' into v_desc from public.packages where id = p_ref;
    if (v_add->>'amount')::numeric > 0 then
      v_amount := v_amount + (v_add->>'amount')::numeric; v_desc := v_desc || ' + add-ons: ' || (v_add->>'names');
    end if;
    v_meta := jsonb_build_object('package_id', p_ref, 'billing', coalesce(p_billing,'monthly'), 'modules', v_add->'keys');
  else raise exception 'Unknown order type'; end if;
  v_gst := round(v_amount * public.gst_rate(), 2);
  insert into public.payments (business_id, kind, description, amount, gst, total, meta)
  values (p_business, p_kind, v_desc, v_amount, v_gst, v_amount + v_gst, v_meta) returning id into v_id;
  return jsonb_build_object('payment_id', v_id, 'description', v_desc, 'amount', v_amount, 'gst', v_gst, 'total', v_amount + v_gst);
end $function$
;

CREATE OR REPLACE FUNCTION public.order_wa_credits(p_business uuid, p_marketing integer, p_utility integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r jsonb := public.wa_custom_rates(); m int := greatest(coalesce(p_marketing, 0), 0); u int := greatest(coalesce(p_utility, 0), 0);
        v_amount numeric; v_gst numeric; v_desc text; v_id uuid;
begin
  if not public.is_member(p_business) then raise exception 'Not allowed'; end if;
  if m + u = 0 then raise exception 'Enter how many credits you want'; end if;
  if m > 200000 or u > 200000 then raise exception 'For more than 2,00,000 credits, please contact Branditude'; end if;
  v_amount := round(m * (r->>'marketing')::numeric + u * (r->>'utility')::numeric, 2);
  if v_amount < 1 then raise exception 'The minimum order is Rs 1'; end if;
  v_desc := 'WhatsApp credits: ' || concat_ws(' + ', case when m > 0 then m || ' promotional' end, case when u > 0 then u || ' utility' end);
  v_gst := round(v_amount * public.gst_rate(), 2);
  insert into public.payments (business_id, kind, description, amount, gst, total, meta)
  values (p_business, 'wa_credits', v_desc, v_amount, v_gst, v_amount + v_gst, jsonb_build_object('marketing', m, 'utility', u, 'credits', m + u, 'custom', true))
  returning id into v_id;
  return jsonb_build_object('payment_id', v_id, 'description', v_desc, 'amount', v_amount, 'gst', v_gst, 'total', v_amount + v_gst);
end $function$
;

CREATE OR REPLACE FUNCTION public.wa_custom_rates()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s jsonb := (select value from public.settings where key = 'meta_rates'); lo numeric; hi numeric; cm numeric; k text; c numeric; out jsonb := '{}';
begin
  if public.is_reseller_user() then return null; end if;
  lo := coalesce((s->>'min_margin')::numeric, 20); hi := coalesce((s->>'max_margin')::numeric, 40);
  cm := least(greatest(coalesce((s->>'custom_margin')::numeric, hi), lo), hi);
  foreach k in array array['marketing', 'utility'] loop
    c := public.meta_cost(k);
    out := out || jsonb_build_object(k, trunc(c * (1 + cm / 100), 4));
  end loop;
  return out;
end $function$
;
