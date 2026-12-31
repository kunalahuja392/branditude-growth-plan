-- =====================================================================================================
-- WhatsApp credit price per shop (Kunal, 31 Dec 2026; first for Glapss Kids Style).
--  * businesses.wa_rates: null for every shop = standard prices, exactly as before.
--    When set (only from Admin): {"utility": 0.1219, "marketing": 0.9149, "gst": 18} = price per message before GST, and the GST %.
--  * wa_custom_rates(p_business): that shop's rates (+ gst) when set; otherwise the standard rates as before.
--  * order_wa_credits: uses the shop's rates and adds its GST once (the general GST setting is 0 today, so nothing was added before).
--  * create_order: a shop with its own rates can't buy the standard packs (they're hidden on its page too).
--  * admin_set_wa_rates: Branditude staff set or clear the shop's rates.
-- Owners can't change wa_rates: owners update businesses only through named columns, and this isn't one.
-- To undo: drop admin_set_wa_rates and wa_custom_rates(uuid); restore order_wa_credits/create_order from
-- supabase/backups/20261231_before_120_wa_rates.sql; drop the column.
-- =====================================================================================================
alter table public.businesses add column if not exists wa_rates jsonb;

create or replace function public.wa_custom_rates(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare w jsonb;
begin
  if p_business is not null and (public.is_member(p_business) or public.is_staff()) then
    select wa_rates into w from public.businesses where id = p_business;
    if w is not null and (w->>'utility') is not null and (w->>'marketing') is not null then
      return jsonb_build_object('marketing', (w->>'marketing')::numeric, 'utility', (w->>'utility')::numeric, 'gst', coalesce((w->>'gst')::numeric, 18), 'own', true);
    end if;
  end if;
  return public.wa_custom_rates();
end $$;
revoke execute on function public.wa_custom_rates(uuid) from public, anon;
grant execute on function public.wa_custom_rates(uuid) to authenticated;

create or replace function public.order_wa_credits(p_business uuid, p_marketing integer, p_utility integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; m int := greatest(coalesce(p_marketing, 0), 0); u int := greatest(coalesce(p_utility, 0), 0);
        v_amount numeric; v_gst numeric; v_desc text; v_id uuid;
begin
  if not public.is_member(p_business) then raise exception 'Not allowed'; end if;
  r := public.wa_custom_rates(p_business);
  if m + u = 0 then raise exception 'Enter how many credits you want'; end if;
  if m > 200000 or u > 200000 then raise exception 'For more than 2,00,000 credits, please contact Branditude'; end if;
  v_amount := round(m * (r->>'marketing')::numeric + u * (r->>'utility')::numeric, 2);
  if v_amount < 1 then raise exception 'The minimum order is Rs 1'; end if;
  v_desc := 'WhatsApp credits: ' || concat_ws(' + ', case when m > 0 then m || ' promotional' end, case when u > 0 then u || ' utility' end);
  -- GST once: the shop's own GST when it has its own rates, otherwise the general setting as before
  v_gst := round(v_amount * case when coalesce((r->>'own')::boolean, false) then (r->>'gst')::numeric / 100 else public.gst_rate() end, 2);
  insert into public.payments (business_id, kind, description, amount, gst, total, meta)
  values (p_business, 'wa_credits', v_desc, v_amount, v_gst, v_amount + v_gst, jsonb_build_object('marketing', m, 'utility', u, 'credits', m + u, 'custom', true))
  returning id into v_id;
  return jsonb_build_object('payment_id', v_id, 'description', v_desc, 'amount', v_amount, 'gst', v_gst, 'total', v_amount + v_gst);
end $$;

-- create_order: refuse standard packs for a shop with its own rates (everything else unchanged)
do $do$
declare d text := pg_get_functiondef('public.create_order(uuid,text,uuid,text)'::regprocedure);
begin
  if position('wa_rates' in d) = 0 then
    d := replace(d, $x$    select * into r from public.wa_credit_packs where id = p_ref and active; if not found then raise exception 'Pack not available'; end if;$x$,
      $x$    if (select wa_rates from public.businesses where id = p_business) is not null then raise exception 'Your shop has its own message rates. Use "Buy exactly what you need".'; end if;
    select * into r from public.wa_credit_packs where id = p_ref and active; if not found then raise exception 'Pack not available'; end if;$x$);
    if position('wa_rates' in d) = 0 then raise exception 'create_order did not match; not changed'; end if;
    execute d;
  end if;
end $do$;

create or replace function public.admin_set_wa_rates(p_business uuid, p_utility numeric, p_marketing numeric, p_gst numeric default 18) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Not allowed'; end if;
  if p_utility is null and p_marketing is null then
    update public.businesses set wa_rates = null where id = p_business; return null;
  end if;
  if p_utility is null or p_marketing is null or p_utility <= 0 or p_marketing <= 0 or p_utility > 10 or p_marketing > 10 then
    raise exception 'Enter both rates per message, for example 0.1219 and 0.9149'; end if;
  if p_gst is null or p_gst < 0 or p_gst > 28 then raise exception 'GST must be between 0 and 28'; end if;
  update public.businesses set wa_rates = jsonb_build_object('utility', p_utility, 'marketing', p_marketing, 'gst', p_gst) where id = p_business;
  return (select wa_rates from public.businesses where id = p_business);
end $$;
revoke execute on function public.admin_set_wa_rates(uuid, numeric, numeric, numeric) from public, anon;
grant execute on function public.admin_set_wa_rates(uuid, numeric, numeric, numeric) to authenticated;
