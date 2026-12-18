-- Daily report to the owner on WhatsApp (18 Dec 2026), for every kind of business.
-- At the hour the owner picks (IST), the owner-report edge function sends one WhatsApp template message with the day's
-- sales, payment modes, Zomato/Swiggy, expenses, money still to collect and the top seller.
-- Sent from Branditude's WhatsApp number with the approved utility template "daily_report". No credits are charged.

create table if not exists public.owner_reports (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  enabled     boolean not null default true,
  phone       text not null default '',
  name        text not null default '',
  hour        int not null default 23 check (hour between 0 and 23),
  last_day    date,
  last_status text not null default '',
  last_error  text not null default '',
  updated_at  timestamptz not null default now()
);
alter table public.owner_reports enable row level security;
drop policy if exists owner_reports_read on public.owner_reports;
create policy owner_reports_read on public.owner_reports for select to authenticated using (public.biz_admin(business_id));
grant select on public.owner_reports to authenticated;

create or replace function public.owner_report_save(p_business uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare ph text := regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g');
begin
  if not public.biz_admin(p_business) then raise exception 'Only the owner can change this'; end if;
  if length(ph) = 10 then ph := '91' || ph; end if;
  if coalesce((p->>'enabled')::boolean, true) and (length(ph) < 11 or length(ph) > 15) then raise exception 'Enter a valid WhatsApp number'; end if;
  insert into public.owner_reports (business_id, enabled, phone, name, hour)
  values (p_business, coalesce((p->>'enabled')::boolean, true), ph, left(coalesce(p->>'name', ''), 40), coalesce((p->>'hour')::int, 23))
  on conflict (business_id) do update set enabled = excluded.enabled, phone = excluded.phone, name = excluded.name, hour = excluded.hour, updated_at = now();
end $$;
grant execute on function public.owner_report_save(uuid, jsonb) to authenticated;

-- ₹ in Indian grouping (12,34,567)
create or replace function public.inr_txt(x numeric) returns text language sql immutable as $$
  select '₹' || case when abs(round(coalesce(x, 0))) < 1000 then round(coalesce(x, 0))::text
    else regexp_replace(left(round(abs(x))::text, length(round(abs(x))::text) - 3), '(\d)(?=(\d\d)+$)', '\1,', 'g') || ',' || right(round(abs(x))::text, 3) end
$$;

-- The day's numbers for one business (IST day)
create or replace function public.owner_day_figures(b uuid, d date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb; s numeric := 0; n int := 0; v_due numeric := 0; modes jsonb := '{}'; online jsonb := '{}'; exp numeric := 0; top text := ''; t1 numeric; t2 int;
begin
  -- restaurant / café bills
  select coalesce(sum(total), 0), count(*), coalesce(sum(pos_bills.due), 0) into s, n, v_due
    from public.pos_bills where business_id = b and status <> 'void' and (created_at at time zone 'Asia/Kolkata')::date = d;
  select coalesce(jsonb_object_agg(m, amt), '{}') into modes from (
    select lower(p->>'mode') m, sum((p->>'amount')::numeric) amt
      from public.pos_bills pb, jsonb_array_elements(pb.payments) p
     where pb.business_id = b and pb.status <> 'void' and (pb.created_at at time zone 'Asia/Kolkata')::date = d and coalesce(pb.channel, '') = ''
     group by 1) x;
  select coalesce(jsonb_object_agg(channel, amt), '{}') into online from (
    select channel, sum(total) amt from public.pos_bills
     where business_id = b and status <> 'void' and coalesce(channel, '') <> '' and (created_at at time zone 'Asia/Kolkata')::date = d group by 1) x;
  select it->>'name' || ' (' || sum((it->>'qty')::numeric)::int || ')' into top
    from public.pos_bills pb, jsonb_array_elements(pb.items) it
   where pb.business_id = b and pb.status <> 'void' and (pb.created_at at time zone 'Asia/Kolkata')::date = d
   group by it->>'name' order by sum((it->>'qty')::numeric) desc limit 1;
  -- gaming clubs
  if to_regclass('public.gc_bills') is not null then
    select coalesce(sum(total), 0), count(*), coalesce(sum(gc_bills.due), 0) into t1, t2, v_due
      from public.gc_bills where business_id = b and status <> 'void' and (created_at at time zone 'Asia/Kolkata')::date = d;
    if t2 > 0 then s := s + t1; n := n + t2;
      select coalesce(jsonb_object_agg(m, amt), modes) into modes from (select lower(mode) m, sum(amount) amt from public.gc_payments
        where business_id = b and (created_at at time zone 'Asia/Kolkata')::date = d group by 1) x;
      select coalesce(top, '') || coalesce((select station_name || ' (' || count(*) || case when count(*) = 1 then ' bill)' else ' bills)' end from public.gc_bills where business_id = b and status <> 'void'
        and (created_at at time zone 'Asia/Kolkata')::date = d group by station_name order by count(*) desc limit 1), '') into top;
    end if;
    select exp + coalesce(sum(amount), 0) into exp from public.gc_expenses where business_id = b and day = d;
  end if;
  -- coaching / school: fees collected
  if n = 0 then
    select coalesce(sum(amount), 0), count(*) into t1, t2 from public.cl_payments where business_id = b and paid_on = d;
    if t2 > 0 then s := t1; n := t2;
      select coalesce(jsonb_object_agg(m, amt), '{}') into modes from (select lower(mode) m, sum(amount) amt from public.cl_payments where business_id = b and paid_on = d group by 1) x;
      select coalesce(sum(amount - discount - paid), 0) into v_due from public.cl_fees where business_id = b and status = 'due' and due_date <= d;
    end if;
  end if;
  -- shops and others: visits logged
  if n = 0 then
    select coalesce(sum(net), 0), count(*) into s, n from public.visits where business_id = b and (created_at at time zone 'Asia/Kolkata')::date = d;
  end if;
  -- expenses and purchases entered in Accounts
  select exp + coalesce(sum(total), 0) into exp from public.acc_vouchers
   where business_id = b and vdate = d and (entry in ('expense', 'salary') or vtype = 'purchase');
  return jsonb_build_object('sales', s, 'bills', n, 'due', v_due, 'modes', modes, 'online', online, 'expenses', exp, 'top', coalesce(nullif(top, ''), '—'));
end $$;
revoke execute on function public.owner_day_figures(uuid, date) from public, anon, authenticated;

-- What to send (service role only)
create or replace function public.owner_report_payload(b uuid, d date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o public.owner_reports; f jsonb; bz text; pay text; onl text;
begin
  select * into o from public.owner_reports where business_id = b;
  select name into bz from public.businesses where id = b;
  f := public.owner_day_figures(b, d);
  select coalesce(string_agg(initcap(key) || ' ' || public.inr_txt(value::numeric), ' · ' order by value::numeric desc), 'none') into pay
    from jsonb_each_text(f->'modes') where value::numeric > 0;
  select coalesce(string_agg(initcap(key) || ' ' || public.inr_txt(value::numeric), ' · ' order by key), 'none') into onl
    from jsonb_each_text(f->'online') where value::numeric > 0;
  return jsonb_build_object('phone', o.phone, 'name', coalesce(nullif(o.name, ''), 'there'), 'figures', f,
    'params', jsonb_build_array(bz, to_char(d, 'Dy DD Mon'), public.inr_txt((f->>'sales')::numeric), (f->>'bills'), pay, onl,
                                public.inr_txt((f->>'expenses')::numeric), public.inr_txt((f->>'due')::numeric), f->>'top'));
end $$;
revoke execute on function public.owner_report_payload(uuid, date) from public, anon, authenticated;

-- Businesses whose report is due now (service role only)
create or replace function public.owner_report_jobs() returns table (business_id uuid, day date)
language sql stable security definer set search_path = public as $$
  select o.business_id, (now() at time zone 'Asia/Kolkata')::date
    from public.owner_reports o join public.businesses b on b.id = o.business_id
   where o.enabled and length(o.phone) between 11 and 15 and b.status = 'active'
     and extract(hour from now() at time zone 'Asia/Kolkata') >= o.hour
     and (o.last_day is null or o.last_day < (now() at time zone 'Asia/Kolkata')::date)
$$;
revoke execute on function public.owner_report_jobs() from public, anon, authenticated;

create or replace function public.owner_report_done(b uuid, d date, p_status text, p_error text) returns void
language sql security definer set search_path = public as $$
  update public.owner_reports set last_day = case when p_status = 'sent' then d else last_day end, last_status = p_status, last_error = coalesce(p_error, '')
   where business_id = b
$$;
revoke execute on function public.owner_report_done(uuid, date, text, text) from public, anon, authenticated;

-- WhatsApp template (submit from Super admin → WhatsApp, or the owner-report function's "submit" action)
insert into public.wa_templates (name, language, category, title, body_preview, params, sample, credits_per_message, active, status)
select 'daily_report', 'en', 'utility', 'Daily sales report to the owner',
  E'Hi {{1}}, here is the day report for {{2}} ({{3}}).\n\nSales: {{4}} from {{5}} bills\nPayments: {{6}}\nZomato / Swiggy: {{7}}\nExpenses: {{8}}\nStill to collect: {{9}}\nTop seller: {{10}}\n\nYou can see the full report in your Branditude app.',
  array['Business name','Date','Sales','Bills','Payments by mode','Zomato / Swiggy','Expenses','Still to collect','Top seller'],
  array['ALL AROUND @99','Fri 18 Dec','₹8,450','62','Upi ₹5,200 · Cash ₹2,900 · Card ₹350','Swiggy ₹1,240 · Zomato ₹980','₹2,150','₹0','Paneer Momos (18)'],
  1, false, 'pending'
where not exists (select 1 from public.wa_templates where name = 'daily_report' and business_id is null);

-- Every 15 minutes (Supabase only)
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'owner-report-15min';
    perform cron.schedule('owner-report-15min', '*/15 * * * *', $job$
      select net.http_post(url := 'https://dumninwceiqvevndpupc.supabase.co/functions/v1/owner-report',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select value from public.internal_secrets where key = 'cron_secret')),
        body := '{"action":"cron"}'::jsonb, timeout_milliseconds := 30000);
    $job$);
  end if;
end $$;
