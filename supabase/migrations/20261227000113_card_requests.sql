-- Customers ask for a loyalty card by scanning the shop's "Get your loyalty card" QR (27 Dec 2026, Kunal's request).
-- Off for every shop until the owner switches it on; approval is the starting choice ("allow everyone" is a separate switch).
-- Separate from the Self check-in QR (which adds a visit for someone who already has a card).
-- Guards: a number that already has a customer record at that shop gets no second card and sees nothing of the existing one;
--   one open request per number; a turned-down number waits 24 hours; at most 60 requests an hour per shop;
--   the owner can replace the QR (old one stops working); shops only ever see their own requests.

alter table public.loyalty_programs
  add column if not exists req_enabled boolean not null default false,
  add column if not exists req_auto boolean not null default false,
  add column if not exists req_code text;

create table if not exists public.card_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  phone text not null,
  birthday date,
  email text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  customer_id uuid references public.customers(id) on delete set null,
  req_token text not null default replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid
);
create index if not exists card_requests_biz on public.card_requests (business_id, status, created_at desc);
create unique index if not exists card_requests_one_open on public.card_requests (business_id, phone) where status = 'pending';
create unique index if not exists card_requests_token on public.card_requests (req_token);
alter table public.card_requests enable row level security;
drop policy if exists card_requests_read on public.card_requests;
create policy card_requests_read on public.card_requests for select using (public.is_member(business_id) or public.is_staff());
revoke insert, update, delete on public.card_requests from anon, authenticated;

-- Same steps as give_card (one card system), without the staff check; only called from the functions below.
create or replace function public.card_give_internal(p_business uuid, p_name text, p_phone text, p_birthday date, p_email text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare lp record; c record; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  insert into public.customers (business_id, name, phone, birthday, email)
  values (p_business, left(trim(p_name), 80), p_phone, p_birthday, nullif(trim(coalesce(p_email, '')), ''))
  on conflict (business_id, phone) do update set birthday = coalesce(public.customers.birthday, excluded.birthday), email = coalesce(public.customers.email, excluded.email);
  select * into lp from public.loyalty_programs where business_id = p_business;
  if found and lp.card_optin then
    update public.customers set card_started = today, card_expires = case when lp.card_days > 0 then today + lp.card_days end
     where business_id = p_business and phone = p_phone and (card_started is null or (card_expires is not null and card_expires < today));
  end if;
  select id, name, phone, card_token into c from public.customers where business_id = p_business and phone = p_phone;
  return jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'token', c.card_token);
end $$;
revoke execute on function public.card_give_internal(uuid, text, text, date, text) from public, anon, authenticated;

-- What the form page shows (shop name only; no price, no other data).
create or replace function public.card_request_info(p_code text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare lp record; b record;
begin
  if length(coalesce(p_code, '')) < 8 then return jsonb_build_object('status', 'off'); end if;
  select * into lp from public.loyalty_programs where req_code = p_code;
  if not found or not lp.enabled or not lp.req_enabled or not public.has_module(lp.business_id, 'loyalty') or not public.biz_open(lp.business_id) then
    return jsonb_build_object('status', 'off');
  end if;
  select name, logo_url, coalesce(nullif(country_code, ''), '91') cc into b from public.businesses where id = lp.business_id;
  return jsonb_build_object('status', 'open', 'business', b.name, 'logo', b.logo_url, 'card', lp.name, 'auto', lp.req_auto, 'cc', b.cc);
end $$;
grant execute on function public.card_request_info(text) to anon, authenticated;

create or replace function public.card_request(p_code text, p_name text, p_phone text, p_birthday date default null, p_email text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare lp record; cc text; v_phone text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'); r record; g jsonb; tok text;
begin
  if length(coalesce(p_code, '')) < 8 then return jsonb_build_object('status', 'off'); end if;
  select * into lp from public.loyalty_programs where req_code = p_code;
  if not found or not lp.enabled or not lp.req_enabled or not public.has_module(lp.business_id, 'loyalty') or not public.biz_open(lp.business_id) then
    return jsonb_build_object('status', 'off');
  end if;
  select coalesce(nullif(country_code, ''), '91') into cc from public.businesses where id = lp.business_id;
  if length(v_phone) = 10 then v_phone := cc || v_phone; end if;
  if length(v_phone) < 11 or length(v_phone) > 15 then return jsonb_build_object('status', 'bad', 'error', 'Enter a valid mobile number'); end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return jsonb_build_object('status', 'bad', 'error', 'Enter your name'); end if;
  if p_email is not null and trim(p_email) <> '' and trim(p_email) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('status', 'bad', 'error', 'Check your email address'); end if;
  if p_birthday is not null and (p_birthday > current_date or p_birthday < date '1900-01-01') then return jsonb_build_object('status', 'bad', 'error', 'Check your birthday'); end if;
  -- Already a customer here: no second card, and nothing about the existing one is shown.
  if exists (select 1 from public.customers where business_id = lp.business_id and phone = v_phone) then
    return jsonb_build_object('status', 'exists');
  end if;
  select * into r from public.card_requests where business_id = lp.business_id and phone = v_phone and status = 'pending';
  if found then return jsonb_build_object('status', 'pending', 'req', r.req_token); end if;
  if exists (select 1 from public.card_requests where business_id = lp.business_id and phone = v_phone and status = 'rejected' and decided_at > now() - interval '24 hours') then
    return jsonb_build_object('status', 'wait');
  end if;
  if (select count(*) from public.card_requests where business_id = lp.business_id and created_at > now() - interval '1 hour') >= 60 then
    return jsonb_build_object('status', 'busy');
  end if;
  if lp.req_auto then
    g := public.card_give_internal(lp.business_id, p_name, v_phone, p_birthday, p_email);
    insert into public.card_requests (business_id, name, phone, birthday, email, status, customer_id, decided_at)
    values (lp.business_id, left(trim(p_name), 80), v_phone, p_birthday, nullif(trim(coalesce(p_email, '')), ''), 'approved', (g->>'id')::uuid, now());
    return jsonb_build_object('status', 'approved', 'token', g->>'token');
  end if;
  insert into public.card_requests (business_id, name, phone, birthday, email)
  values (lp.business_id, left(trim(p_name), 80), v_phone, p_birthday, nullif(trim(coalesce(p_email, '')), '')) returning req_token into tok;
  return jsonb_build_object('status', 'pending', 'req', tok);
end $$;
grant execute on function public.card_request(text, text, text, date, text) to anon, authenticated;

-- The customer's page checks its own request (only with the private request token kept on their phone).
create or replace function public.card_request_status(p_req text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('status', r.status, 'business', b.name,
            'token', case when r.status = 'approved' then (select card_token from public.customers c where c.id = r.customer_id) end)
     from public.card_requests r join public.businesses b on b.id = r.business_id where r.req_token = p_req and length(p_req) >= 20),
    jsonb_build_object('status', 'unknown'))
$$;
grant execute on function public.card_request_status(text) to anon, authenticated;

-- Owner settings. p: {enabled, auto, new_code}
create or replace function public.save_card_request(p_business uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare lp record;
begin
  if not public.can_write(p_business) then raise exception '%', coalesce(public.locked_reason(p_business), 'Not allowed'); end if;
  select * into lp from public.loyalty_programs where business_id = p_business;
  if not found then raise exception 'Set up the loyalty card first'; end if;
  update public.loyalty_programs set
    req_enabled = coalesce((p->>'enabled')::boolean, req_enabled),
    req_auto = coalesce((p->>'auto')::boolean, req_auto),
    req_code = case when req_code is null or coalesce((p->>'new_code')::boolean, false)
                    then substr(replace(gen_random_uuid()::text, '-', ''), 1, 18) else req_code end
   where business_id = p_business returning * into lp;
  return jsonb_build_object('enabled', lp.req_enabled, 'auto', lp.req_auto, 'code', lp.req_code);
end $$;
grant execute on function public.save_card_request(uuid, jsonb) to authenticated;

-- Owner approves or turns down a request.
create or replace function public.card_request_decide(p_business uuid, p_id uuid, p_ok boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; g jsonb := '{}'::jsonb;
begin
  if not public.can_write(p_business) then raise exception '%', coalesce(public.locked_reason(p_business), 'Not allowed'); end if;
  select * into r from public.card_requests where id = p_id and business_id = p_business for update;
  if not found then raise exception 'Not found'; end if;
  if r.status <> 'pending' then raise exception 'Already done'; end if;
  if p_ok then
    if not public.has_module(p_business, 'loyalty') then raise exception 'Loyalty card isn''t switched on for your shop'; end if;
    g := public.card_give_internal(p_business, r.name, r.phone, r.birthday, r.email);
    update public.card_requests set status = 'approved', customer_id = (g->>'id')::uuid, decided_at = now(), decided_by = auth.uid() where id = r.id;
  else
    update public.card_requests set status = 'rejected', decided_at = now(), decided_by = auth.uid() where id = r.id;
  end if;
  return g || jsonb_build_object('ok', p_ok);
end $$;
grant execute on function public.card_request_decide(uuid, uuid, boolean) to authenticated;
