-- Delivery partners (13 Dec 2026): Porter stopped its API for food, so online orders now book Borzo, Shadowfax or
-- Shiprocket Quick through the fd-delivery function: it asks every connected partner for a price and pickup time and
-- books "the fastest at a reasonable rate" (fastest among quotes within 25% + ₹15 of the cheapest), or the partner the
-- restaurant fixed. fd_settings.delivery_by keeps the value 'porter', which now means "delivery partner" (prepaid only).
alter table public.orders add column if not exists delivery_partner text not null default '';
alter table public.fd_settings add column if not exists partner_pick text not null default 'auto';
alter table public.fd_settings drop constraint if exists fd_settings_partner_pick_check;
alter table public.fd_settings add constraint fd_settings_partner_pick_check check (partner_pick in ('auto', 'borzo', 'shadowfax', 'shiprocket'));
alter table public.fd_keys drop constraint if exists fd_keys_provider_check;
alter table public.fd_keys add constraint fd_keys_provider_check check (provider in ('razorpay', 'cashfree', 'porter', 'borzo', 'shadowfax', 'shiprocket'));

create or replace function public.fd_keys_save(p_business uuid, p_provider text, p_key_id text, p_secret text, p_extra text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.biz_admin(p_business) and not public.is_staff() then raise exception 'Only the owner can add keys'; end if;
  if p_provider not in ('razorpay', 'cashfree', 'porter', 'borzo', 'shadowfax', 'shiprocket') then raise exception 'Unknown provider'; end if;
  if coalesce(trim(p_secret), '') = '' then
    delete from public.fd_keys where business_id = p_business and provider = p_provider;
    update public.fd_settings set gateway = 'branditude' where business_id = p_business and gateway = 'own_' || p_provider;
    return;
  end if;
  insert into public.fd_keys (business_id, provider, key_id, key_secret, extra) values (p_business, p_provider, trim(coalesce(p_key_id, '')), trim(coalesce(p_secret, '')), trim(coalesce(p_extra, '')))
  on conflict (business_id, provider) do update set key_id = excluded.key_id, key_secret = excluded.key_secret, extra = excluded.extra, updated_at = now();
end $$;

create or replace function public.fd_partner_save(p_business uuid, p_pick text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.can_use(p_business, 'food_online') and public.has_perm(p_business, 'settings')) and not public.is_staff() then raise exception 'Only the owner can change this'; end if;
  update public.fd_settings set partner_pick = p_pick, updated_at = now() where business_id = p_business;
end $$;
revoke execute on function public.fd_partner_save(uuid, text) from public, anon;
grant execute on function public.fd_partner_save(uuid, text) to authenticated;

create or replace function public.fd_update_delivery(p_order uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.orders set porter_order = coalesce(p->>'porter_order', porter_order), porter_status = coalesce(p->>'porter_status', porter_status),
    porter_fare = coalesce((p->>'porter_fare')::numeric, porter_fare), tracking_url = coalesce(p->>'tracking_url', tracking_url),
    delivery_partner = coalesce(p->>'delivery_partner', delivery_partner),
    rider_name = coalesce(p->>'rider_name', rider_name), rider_phone = coalesce(p->>'rider_phone', rider_phone),
    status = case when p->>'status' = 'out_for_delivery' and status in ('preparing', 'ready') then 'out_for_delivery'
                  when p->>'status' = 'delivered' and status in ('preparing', 'ready', 'out_for_delivery') then 'delivered' else status end,
    done_at = case when p->>'status' = 'delivered' then coalesce(done_at, now()) else done_at end,
    pay_status = coalesce(p->>'pay_status', pay_status), gw_order = coalesce(p->>'gw_order', gw_order), updated_at = now()
  where id = p_order;
end $$;
revoke execute on function public.fd_update_delivery(uuid, jsonb) from public, anon, authenticated;

-- partner webhooks: one random key per partner, made here (nobody types it)
insert into public.internal_secrets (key, value)
select k, encode(gen_random_bytes(18), 'hex') from unnest(array['delivery_webhook']) k
where exists (select 1 from pg_extension where extname = 'pgcrypto') and not exists (select 1 from public.internal_secrets where key = k);

-- the 5-minute refresh now goes to fd-delivery (Porter is gone for food)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'fd-cron-5min';
    perform cron.schedule('fd-cron-5min', '*/5 * * * *', $job$
      select net.http_post(url := 'https://dumninwceiqvevndpupc.supabase.co/functions/v1/fd-delivery',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.internal_secrets where key = 'cron_secret')),
        body := '{"action":"cron"}'::jsonb, timeout_milliseconds := 30000);
      select net.http_post(url := 'https://dumninwceiqvevndpupc.supabase.co/functions/v1/fd-app-build',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.internal_secrets where key = 'cron_secret')),
        body := '{"action":"cron"}'::jsonb, timeout_milliseconds := 30000);
    $job$);
  end if;
end $$;
