-- Payment QR codes on POS bills, with rules for which QR collects which bill.
--   * pay_qrs: one row per UPI QR (read from an uploaded QR photo or typed). Rules: bills from min_bill up to max_bill,
--     at most daily_cap / monthly_cap collected through it. The first QR (by sort) whose rules allow the amount is used.
--   * Only people who can change Settings (owner, admin, or staff given Settings) can add or change QRs: they decide where money goes.
--   * pos_bills.qr_id: which QR a UPI payment went to; collections per QR come from these bills' UPI payments.
--   * menu_settings.bill_qr: print the QR (with the exact amount) on bills.

create table if not exists public.pay_qrs (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  label       text not null check (length(trim(label)) between 1 and 40),
  upi_uri     text not null check (upi_uri ~* '^upi://pay\?' and length(upi_uri) <= 600),
  vpa         text not null check (vpa ~ '^[A-Za-z0-9._-]{2,200}@[A-Za-z0-9.-]{2,64}$'),
  payee       text not null default '' check (length(payee) <= 60),
  min_bill    numeric check (min_bill is null or min_bill >= 0),
  max_bill    numeric check (max_bill is null or max_bill > 0),
  daily_cap   numeric check (daily_cap is null or daily_cap > 0),
  monthly_cap numeric check (monthly_cap is null or monthly_cap > 0),
  sort        int not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (min_bill is null or max_bill is null or max_bill >= min_bill)
);
create index if not exists pay_qrs_biz on public.pay_qrs (business_id, sort);
alter table public.pay_qrs enable row level security;
drop policy if exists pay_qrs_read on public.pay_qrs;
drop policy if exists pay_qrs_ins on public.pay_qrs;
drop policy if exists pay_qrs_upd on public.pay_qrs;
drop policy if exists pay_qrs_del on public.pay_qrs;
create policy pay_qrs_read on public.pay_qrs for select using (public.is_member(business_id) or public.is_staff());
create policy pay_qrs_ins on public.pay_qrs for insert with check (public.can_use(business_id, 'menu') and (public.has_perm(business_id, 'settings') or public.is_staff()));
create policy pay_qrs_upd on public.pay_qrs for update using (public.can_use(business_id, 'menu') and (public.has_perm(business_id, 'settings') or public.is_staff()))
  with check (public.can_use(business_id, 'menu') and (public.has_perm(business_id, 'settings') or public.is_staff()));
create policy pay_qrs_del on public.pay_qrs for delete using (public.can_use(business_id, 'menu') and (public.has_perm(business_id, 'settings') or public.is_staff()));
grant select, insert, update, delete on public.pay_qrs to authenticated;

alter table public.pos_bills add column if not exists qr_id uuid references public.pay_qrs(id) on delete set null;
create index if not exists pos_bills_qr on public.pos_bills (qr_id, created_at) where qr_id is not null;
alter table public.menu_settings add column if not exists bill_qr boolean not null default false;

-- UPI collected through each QR: today, this month (IST), and in a date range
create or replace function public.pay_qr_used(p_business uuid, p_from date default null, p_to date default null) returns table (qr_id uuid, day_amt numeric, month_amt numeric, range_amt numeric)
language sql stable security definer set search_path = public as $$
  with pays as (
    select x.qr_id, ((e->>'at')::timestamptz at time zone 'Asia/Kolkata')::date d, (e->>'amount')::numeric amt
      from public.pos_bills x cross join jsonb_array_elements(x.payments) e
     where x.business_id = p_business and x.qr_id is not null and x.status <> 'void' and e->>'mode' = 'upi'
       and x.created_at > now() - interval '400 days')
  select q.id, coalesce(sum(p.amt) filter (where p.d = (now() at time zone 'Asia/Kolkata')::date), 0),
         coalesce(sum(p.amt) filter (where date_trunc('month', p.d) = date_trunc('month', (now() at time zone 'Asia/Kolkata')::date)), 0),
         coalesce(sum(p.amt) filter (where p.d between coalesce(p_from, '2000-01-01') and coalesce(p_to, '2100-01-01')), 0)
    from public.pay_qrs q left join pays p on p.qr_id = q.id
   where q.business_id = p_business
   group by q.id
$$;
revoke execute on function public.pay_qr_used(uuid, date, date) from public, anon, authenticated;

-- which QR should collect this amount (null when no QR's rules allow it)
create or replace function public.pos_pick_qr(p_business uuid, p_amount numeric) returns jsonb
language plpgsql security definer stable set search_path = public as $$
declare q record;
begin
  if not (public.is_member(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  for q in select p.*, u.day_amt, u.month_amt from public.pay_qrs p join public.pay_qr_used(p_business) u on u.qr_id = p.id
            where p.business_id = p_business and p.active order by p.sort, p.created_at loop
    continue when q.min_bill is not null and p_amount < q.min_bill;
    continue when q.max_bill is not null and p_amount > q.max_bill;
    continue when q.daily_cap is not null and q.day_amt + p_amount > q.daily_cap;
    continue when q.monthly_cap is not null and q.month_amt + p_amount > q.monthly_cap;
    return jsonb_build_object('id', q.id, 'label', q.label, 'upi_uri', q.upi_uri, 'vpa', q.vpa, 'payee', q.payee, 'day', q.day_amt, 'month', q.month_amt);
  end loop;
  return null;
end $$;

-- QRs with what each has collected (for the QR screen and the day report)
create or replace function public.pos_qr_report(p_business uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer stable set search_path = public as $$
begin
  if not (public.is_member(p_business) or public.is_staff()) then raise exception 'Not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'label', p.label, 'vpa', p.vpa, 'active', p.active, 'daily_cap', p.daily_cap, 'monthly_cap', p.monthly_cap,
                                                       'day', u.day_amt, 'month', u.month_amt, 'range', u.range_amt) order by p.sort, p.created_at)
                     from public.pay_qrs p join public.pay_qr_used(p_business, p_from, p_to) u on u.qr_id = p.id where p.business_id = p_business), '[]');
end $$;

-- record which QR took a bill's UPI payment
create or replace function public.pos_bill_qr(p_bill uuid, p_qr uuid) returns void
language plpgsql security definer set search_path = public as $$
declare bl public.pos_bills;
begin
  select * into bl from public.pos_bills where id = p_bill;
  if bl.id is null or not public.can_use(bl.business_id, 'menu') then raise exception 'Not allowed'; end if;
  if p_qr is not null and not exists (select 1 from public.pay_qrs where id = p_qr and business_id = bl.business_id) then raise exception 'Unknown QR'; end if;
  update public.pos_bills set qr_id = p_qr, updated_at = now() where id = p_bill;
end $$;

revoke execute on function public.pos_pick_qr(uuid, numeric), public.pos_qr_report(uuid, date, date), public.pos_bill_qr(uuid, uuid) from public, anon;
grant execute on function public.pos_pick_qr(uuid, numeric), public.pos_qr_report(uuid, date, date), public.pos_bill_qr(uuid, uuid) to authenticated;
