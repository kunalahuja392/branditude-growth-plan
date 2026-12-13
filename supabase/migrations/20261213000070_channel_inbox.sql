-- Incoming Zomato / Swiggy orders (official partner APIs, once Branditude is approved).
--   * channel-webhook edge function receives the platform's calls (header x-api-key = CHANNEL_WEBHOOK_KEY secret), stores each
--     call in channel_inbox and links it to a business through channel_links (the platform's outlet / restaurant id).
--   * The POS shows new orders; staff accept (items matched to the menu, KOT sent as a Zomato / Swiggy order) or reject.
--   * Until the platform approves us and the key is set, nothing arrives; manual entry (068) keeps working.

create table if not exists public.channel_links (
  business_id uuid not null references public.businesses(id) on delete cascade,
  channel     text not null check (channel in ('zomato','swiggy')),
  outlet_id   text not null check (length(outlet_id) between 1 and 64),
  auto_accept boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (channel, outlet_id),
  unique (business_id, channel)
);
alter table public.channel_links enable row level security;
drop policy if exists channel_links_read on public.channel_links;
drop policy if exists channel_links_write on public.channel_links;
create policy channel_links_read on public.channel_links for select using (public.is_member(business_id) or public.is_staff());
create policy channel_links_write on public.channel_links for all
  using (public.can_use(business_id, 'menu') and (public.has_perm(business_id, 'settings') or public.is_staff()))
  with check (public.can_use(business_id, 'menu') and (public.has_perm(business_id, 'settings') or public.is_staff()));
grant select, insert, update, delete on public.channel_links to authenticated;

create table if not exists public.channel_inbox (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid references public.businesses(id) on delete cascade,
  channel      text not null check (channel in ('zomato','swiggy')),
  event        text not null default 'order' check (event in ('order','cancel','status','other')),
  outlet_id    text,
  ext_order_id text,
  customer     text not null default '',
  total        numeric,
  items        jsonb not null default '[]',     -- [{name, qty, price, ext_id}] read from the payload
  payload      jsonb not null,
  status       text not null default 'new' check (status in ('new','accepted','rejected','cancelled','info','unmatched')),
  order_ref    text,
  note         text not null default '',
  received_at  timestamptz not null default now(),
  handled_at   timestamptz,
  handled_by   uuid
);
create unique index if not exists channel_inbox_once on public.channel_inbox (channel, ext_order_id) where event = 'order' and ext_order_id is not null;
create index if not exists channel_inbox_biz on public.channel_inbox (business_id, status, received_at desc);
alter table public.channel_inbox enable row level security;
drop policy if exists channel_inbox_read on public.channel_inbox;
create policy channel_inbox_read on public.channel_inbox for select using (public.is_member(business_id) or public.is_staff());
grant select on public.channel_inbox to authenticated;

-- accept: send the matched items as a Zomato / Swiggy KOT. p_items = [{item_id, qty, o?, note?}]
create or replace function public.pos_inbox_accept(p_id uuid, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ib public.channel_inbox; k jsonb;
begin
  select * into ib from public.channel_inbox where id = p_id for update;
  if ib.id is null or ib.business_id is null or not public.can_use(ib.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if ib.status <> 'new' then raise exception 'This order was already %', ib.status; end if;
  k := public.pos_kot(ib.business_id, jsonb_build_object('channel', ib.channel, 'channel_ref', coalesce(ib.ext_order_id, left(ib.id::text, 8)),
         'items', p_items, 'customer_name', ib.customer, 'note', ib.note));
  update public.channel_inbox set status = 'accepted', order_ref = k->>'ref', handled_at = now(), handled_by = auth.uid() where id = p_id;
  return k;
end $$;

create or replace function public.pos_inbox_reject(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare ib public.channel_inbox;
begin
  select * into ib from public.channel_inbox where id = p_id for update;
  if ib.id is null or ib.business_id is null or not public.can_use(ib.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if ib.status <> 'new' then raise exception 'This order was already %', ib.status; end if;
  if length(trim(coalesce(p_reason, ''))) < 2 then raise exception 'Say why the order is rejected'; end if;
  update public.channel_inbox set status = 'rejected', note = left(trim(p_reason), 200), handled_at = now(), handled_by = auth.uid() where id = p_id;
end $$;

-- called by the edge function (service role only): store one platform call
create or replace function public.channel_inbox_add(p_channel text, p_event text, p_outlet text, p_order text, p_customer text, p_total numeric, p_items jsonb, p_note text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b uuid; v_id uuid; v_status text;
begin
  select business_id into b from public.channel_links where channel = p_channel and outlet_id = p_outlet;
  if p_event = 'order' then
    insert into public.channel_inbox (business_id, channel, event, outlet_id, ext_order_id, customer, total, items, note, payload, status)
    values (b, p_channel, 'order', p_outlet, p_order, left(coalesce(p_customer, ''), 60), p_total, coalesce(p_items, '[]'), left(coalesce(p_note, ''), 300), p_payload,
            case when b is null then 'unmatched' else 'new' end)
    on conflict (channel, ext_order_id) where event = 'order' and ext_order_id is not null do nothing
    returning id into v_id;
    return jsonb_build_object('id', v_id, 'business', b, 'duplicate', v_id is null);
  end if;
  if p_event = 'cancel' and p_order is not null then
    update public.channel_inbox set status = 'cancelled', handled_at = now() where channel = p_channel and ext_order_id = p_order and event = 'order' and status = 'new';
    get diagnostics v_status = row_count;
  end if;
  insert into public.channel_inbox (business_id, channel, event, outlet_id, ext_order_id, payload, status, note)
  values (b, p_channel, case when p_event in ('cancel','status') then p_event else 'other' end, p_outlet, p_order, p_payload, 'info', left(coalesce(p_note, ''), 300))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'business', b);
end $$;

revoke execute on function public.channel_inbox_add(text, text, text, text, text, numeric, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.channel_inbox_add(text, text, text, text, text, numeric, jsonb, text, jsonb) to service_role;
revoke execute on function public.pos_inbox_accept(uuid, jsonb), public.pos_inbox_reject(uuid, text) from public, anon;
grant execute on function public.pos_inbox_accept(uuid, jsonb), public.pos_inbox_reject(uuid, text) to authenticated;
