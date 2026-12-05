-- Accounts upgrade
-- 1) Automatic sales: gaming bills (incl. memberships & snacks), gaming expenses, POS bills and logged visits post into the books
--    by day: sales go to "Customers who owe you", each payment moves it to Cash / Bank by mode (cash, UPI, card). Unpaid bills
--    stay owed, so the debtors balance always equals real customer dues. Re-running a day replaces that day's entries.
-- 2) Who owes / whom we owe: open gaming & POS dues + manual credit sales and supplier bills (party phone, due date).
-- 3) Recurring entries (rent, electricity...) posted every month on their day.
-- 4) Cash count: count a money account for a day; any difference goes to "Cash short / excess".

-- ---------------------------------------------------------------- schema
alter table public.acc_vouchers add column if not exists due_date date,
                                add column if not exists party_phone text not null default '';
alter table public.acc_vouchers drop constraint if exists acc_vouchers_entry_check;
alter table public.acc_vouchers add constraint acc_vouchers_entry_check check (entry in
  ('income', 'expense', 'asset', 'loan_in', 'loan_out', 'capital_in', 'drawings', 'transfer', 'opening', 'salary', 'advance', 'adjust'));

create table if not exists public.acc_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  auto        boolean not null default true,
  sources     text[]  not null default '{}',          -- gaming, pos, visits
  sync_from   date,
  gst_rate    numeric(5,2) not null default 0 check (gst_rate between 0 and 40),  -- GST inside gaming / visit amounts when bills carry none
  money_map   jsonb   not null default '{}',          -- {"cash": head, "upi": head, "card": head, "visits": head}
  synced_at   timestamptz,
  updated_at  timestamptz not null default now()
);
alter table public.acc_settings enable row level security;
drop policy if exists acc_settings_read on public.acc_settings;
create policy acc_settings_read on public.acc_settings for select using (public.has_perm(business_id, 'accounts') or public.is_staff());
revoke insert, update, delete on public.acc_settings from anon, authenticated;

create table if not exists public.acc_recurring (
  id          uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name        text not null check (length(trim(name)) between 1 and 80),
  entry       text not null default 'expense' check (entry in ('expense', 'income')),
  head_id     uuid not null references public.acc_heads(id),
  money_id    uuid not null references public.acc_heads(id),
  amount      numeric(14,2) not null check (amount > 0),   -- what is paid, GST included
  gst_rate    numeric(5,2) not null default 0 check (gst_rate between 0 and 40),
  party       text not null default '',
  day         int not null default 1 check (day between 1 and 31),
  starts      date not null default current_date,
  ends        date,
  active      boolean not null default true,
  skipped     text[] not null default '{}',               -- months deleted by hand ('YYYY-MM'), never re-posted
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now()
);
create index if not exists acc_recurring_biz on public.acc_recurring (business_id);
alter table public.acc_recurring enable row level security;
drop policy if exists acc_recurring_read on public.acc_recurring;
create policy acc_recurring_read on public.acc_recurring for select using (public.has_perm(business_id, 'accounts') or public.is_staff());
revoke insert, update, delete on public.acc_recurring from anon, authenticated;

create table if not exists public.acc_cash_counts (
  business_id uuid not null references public.businesses(id) on delete cascade,
  head_id     uuid not null references public.acc_heads(id) on delete cascade,
  day         date not null,
  expected    numeric(14,2) not null,
  counted     numeric(14,2) not null,
  diff        numeric(14,2) not null,
  note        text not null default '',
  counted_by  uuid references auth.users(id),
  counted_at  timestamptz not null default now(),
  primary key (business_id, head_id, day)
);
alter table public.acc_cash_counts enable row level security;
drop policy if exists acc_cc_read on public.acc_cash_counts;
create policy acc_cc_read on public.acc_cash_counts for select using (public.has_perm(business_id, 'accounts') or public.is_staff());
revoke insert, update, delete on public.acc_cash_counts from anon, authenticated;

-- ---------------------------------------------------------------- helpers
-- Write (or replace) one automatic voucher with explicit balanced lines. lines: [{h, dr|cr}]
create or replace function public.acc_put_internal(b uuid, p jsonb, lines jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; old_num int; old_vt text; vt text := p->>'vtype'; num int; d date := (p->>'date')::date;
begin
  select id, number, vtype into v_id, old_num, old_vt from public.acc_vouchers where business_id = b and source = p->>'source' and source_ref = p->>'source_ref';
  if v_id is not null then delete from public.acc_vouchers where id = v_id; else v_id := gen_random_uuid(); end if;
  if coalesce((select sum(coalesce((x->>'dr')::numeric, 0)) from jsonb_array_elements(lines) x), 0) <= 0 then return null; end if;
  num := case when old_vt = vt then old_num else coalesce((select max(number) from public.acc_vouchers where business_id = b and vtype = vt), 0) + 1 end;
  insert into public.acc_vouchers (id, business_id, vdate, vtype, entry, number, head_id, money_id, party, narration, taxable, gst_rate, gst, total, source, source_ref)
  values (v_id, b, d, vt, p->>'entry', num, nullif(p->>'head_id', '')::uuid, nullif(p->>'money_id', '')::uuid, left(coalesce(p->>'party', ''), 120), left(coalesce(p->>'narration', ''), 500),
          coalesce((p->>'taxable')::numeric, 0), coalesce((p->>'gst_rate')::numeric, 0), coalesce((p->>'gst')::numeric, 0), (p->>'total')::numeric, p->>'source', p->>'source_ref');
  insert into public.acc_lines (voucher_id, business_id, vdate, head_id, dr, cr)
    select v_id, b, d, (x->>'h')::uuid, round(coalesce((x->>'dr')::numeric, 0), 2), round(coalesce((x->>'cr')::numeric, 0), 2) from jsonb_array_elements(lines) x
    where round(coalesce((x->>'dr')::numeric, 0), 2) + round(coalesce((x->>'cr')::numeric, 0), 2) > 0;
  if (select sum(dr) - sum(cr) from public.acc_lines where voucher_id = v_id) <> 0 then raise exception 'Automatic entry % does not balance', p->>'source_ref'; end if;
  return v_id;
end $$;
revoke execute on function public.acc_put_internal(uuid, jsonb, jsonb) from public, anon, authenticated;

-- Sales voucher: Dr <money> total, Cr Sales (total − gst), Cr Output CGST/SGST
create or replace function public.acc_sales_internal(b uuid, src text, ref text, d date, money uuid, tot numeric, g numeric, rate numeric, note text) returns uuid
language plpgsql security definer set search_path = public as $$
declare half numeric := round(coalesce(g, 0) / 2, 2);
begin
  return public.acc_put_internal(b, jsonb_build_object('source', src, 'source_ref', ref, 'date', d, 'vtype', 'sales', 'entry', 'income', 'head_id', public.acc_sys(b, 'sales'),
      'money_id', money, 'narration', note, 'taxable', tot - coalesce(g, 0), 'gst_rate', case when coalesce(g, 0) > 0 then rate else 0 end, 'gst', coalesce(g, 0), 'total', tot),
    jsonb_build_array(jsonb_build_object('h', money, 'dr', tot), jsonb_build_object('h', public.acc_sys(b, 'sales'), 'cr', tot - coalesce(g, 0)),
                      jsonb_build_object('h', public.acc_sys(b, 'gst_out_c'), 'cr', half), jsonb_build_object('h', public.acc_sys(b, 'gst_out_s'), 'cr', coalesce(g, 0) - half)));
end $$;
revoke execute on function public.acc_sales_internal(uuid, text, text, date, uuid, numeric, numeric, numeric, text) from public, anon, authenticated;

-- Money moves from `src_h` into `dst_h` (customer paid what they owed, cash to bank, ...)
create or replace function public.acc_move_internal(b uuid, src text, ref text, d date, dst_h uuid, src_h uuid, amt numeric, note text, vtype text default 'receipt') returns uuid
language plpgsql security definer set search_path = public as $$
begin
  return public.acc_put_internal(b, jsonb_build_object('source', src, 'source_ref', ref, 'date', d, 'vtype', vtype, 'entry', 'transfer', 'head_id', dst_h, 'money_id', src_h,
      'narration', note, 'taxable', amt, 'total', amt), jsonb_build_array(jsonb_build_object('h', dst_h, 'dr', amt), jsonb_build_object('h', src_h, 'cr', amt)));
end $$;
revoke execute on function public.acc_move_internal(uuid, text, text, date, uuid, uuid, numeric, text, text) from public, anon, authenticated;

create or replace function public.acc_money_internal(b uuid, s public.acc_settings, k text) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select id from public.acc_heads where business_id = b and id = nullif(s.money_map->>k, '')::uuid and class in ('cash', 'bank')),
                  public.acc_sys(b, case when k in ('cash', 'visits') then 'cash' else 'bank' end))
$$;
revoke execute on function public.acc_money_internal(uuid, public.acc_settings, text) from public, anon, authenticated;

-- An expense category for a gaming expense: same name if it exists, else "Other expenses"
create or replace function public.acc_exp_head_internal(b uuid, cat text) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce((select id from public.acc_heads where business_id = b and kind = 'expense' and lower(name) = lower(trim(cat)) limit 1),
                  (select id from public.acc_heads where business_id = b and kind = 'expense' and lower(name) = 'other expenses' limit 1),
                  (select id from public.acc_heads where business_id = b and kind = 'expense' order by sort limit 1))
$$;
revoke execute on function public.acc_exp_head_internal(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 1. automatic sales
create or replace function public.acc_sync_internal(b uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.acc_settings; deb uuid; r record; refs text[] := '{}'; g numeric; rate numeric; n int := 0; srcs text[] := '{}';
  mcash uuid; mupi uuid; mcard uuid; mvis uuid; bank uuid;
begin
  select * into s from public.acc_settings where business_id = b;
  if not found or cardinality(s.sources) = 0 then return jsonb_build_object('entries', 0); end if;
  perform public.acc_setup_internal(b);
  deb := public.acc_sys(b, 'debtors'); bank := public.acc_sys(b, 'bank');
  mcash := public.acc_money_internal(b, s, 'cash'); mupi := public.acc_money_internal(b, s, 'upi'); mcard := public.acc_money_internal(b, s, 'card'); mvis := public.acc_money_internal(b, s, 'visits');
  p_from := greatest(p_from, coalesce(s.sync_from, p_from));

  if 'gaming' = any(s.sources) and to_regclass('public.gc_bills') is not null then
    srcs := srcs || 'gaming'::text;
    for r in select public.gc_bday(b, created_at) d, tax_percent rt, sum(total) tot, sum(tax) tx, count(*) cnt from public.gc_bills
             where business_id = b and status <> 'void' and created_at >= public.gc_day_start(b, p_from) and created_at < public.gc_day_start(b, p_to + 1)
             group by 1, 2 having sum(total) > 0 loop
      if r.tx > 0 then g := r.tx; rate := r.rt; elsif s.gst_rate > 0 then g := r.tot - round(r.tot / (1 + s.gst_rate / 100), 2); rate := s.gst_rate; else g := 0; rate := 0; end if;
      perform public.acc_sales_internal(b, 'gaming', r.d || ':sales:' || r.rt, r.d, deb, r.tot, g, rate, format('Gaming sales: %s bill%s', r.cnt, case when r.cnt = 1 then '' else 's' end));
      refs := refs || ('gaming|' || r.d || ':sales:' || r.rt); n := n + 1;
    end loop;
    for r in select public.gc_bday(b, p.created_at) d, p.mode, sum(p.amount) amt from public.gc_payments p join public.gc_bills x on x.id = p.bill_id and x.status <> 'void'
             where p.business_id = b and p.created_at >= public.gc_day_start(b, p_from) and p.created_at < public.gc_day_start(b, p_to + 1) group by 1, 2 loop
      perform public.acc_move_internal(b, 'gaming', r.d || ':pay:' || r.mode, r.d, case r.mode when 'cash' then mcash when 'upi' then mupi else mcard end, deb, r.amt,
        'Gaming payments received by ' || case r.mode when 'upi' then 'UPI' else r.mode end);
      refs := refs || ('gaming|' || r.d || ':pay:' || r.mode); n := n + 1;
    end loop;
    if to_regclass('public.gc_expenses') is not null then
      for r in select * from public.gc_expenses where business_id = b and day between p_from and p_to loop
        if r.kind = 'expense' then
          perform public.acc_put_internal(b, jsonb_build_object('source', 'gaming', 'source_ref', 'exp:' || r.id, 'date', r.day, 'vtype', 'payment', 'entry', 'expense',
              'head_id', public.acc_exp_head_internal(b, r.category), 'money_id', case r.paid_from when 'bank' then bank else mcash end,
              'narration', trim(r.category || ' ' || r.note) || ' (gaming day sheet)', 'taxable', r.amount, 'total', r.amount),
            jsonb_build_array(jsonb_build_object('h', public.acc_exp_head_internal(b, r.category), 'dr', r.amount), jsonb_build_object('h', case r.paid_from when 'bank' then bank else mcash end, 'cr', r.amount)));
        elsif r.kind = 'to_bank' then perform public.acc_move_internal(b, 'gaming', 'exp:' || r.id, r.day, bank, mcash, r.amount, 'Cash deposited to bank', 'contra');
        else perform public.acc_move_internal(b, 'gaming', 'exp:' || r.id, r.day, mcash, bank, r.amount, 'Cash withdrawn from bank', 'contra'); end if;
        refs := refs || ('gaming|exp:' || r.id); n := n + 1;
      end loop;
    end if;
  end if;

  if 'pos' = any(s.sources) and to_regclass('public.pos_bills') is not null then
    srcs := srcs || 'pos'::text;
    for r in select (created_at at time zone 'Asia/Kolkata')::date d, tax_rate rt, sum(total) tot, sum(tax) tx, count(*) cnt from public.pos_bills
             where business_id = b and status <> 'void' and (created_at at time zone 'Asia/Kolkata')::date between p_from and p_to group by 1, 2 having sum(total) > 0 loop
      perform public.acc_sales_internal(b, 'pos', r.d || ':sales:' || r.rt, r.d, deb, r.tot, r.tx, r.rt, format('Restaurant sales: %s bill%s', r.cnt, case when r.cnt = 1 then '' else 's' end));
      refs := refs || ('pos|' || r.d || ':sales:' || r.rt); n := n + 1;
    end loop;
    for r in select ((e->>'at')::timestamptz at time zone 'Asia/Kolkata')::date d, e->>'mode' mode, sum((e->>'amount')::numeric) amt
             from public.pos_bills x cross join jsonb_array_elements(x.payments) e
             where x.business_id = b and x.status <> 'void' and ((e->>'at')::timestamptz at time zone 'Asia/Kolkata')::date between p_from and p_to group by 1, 2 having sum((e->>'amount')::numeric) > 0 loop
      perform public.acc_move_internal(b, 'pos', r.d || ':pay:' || r.mode, r.d, case r.mode when 'cash' then mcash when 'upi' then mupi else mcard end, deb, r.amt,
        'Restaurant payments received by ' || case r.mode when 'upi' then 'UPI' else r.mode end);
      refs := refs || ('pos|' || r.d || ':pay:' || r.mode); n := n + 1;
    end loop;
  end if;

  if 'visits' = any(s.sources) then
    srcs := srcs || 'visits'::text;
    for r in select (created_at at time zone 'Asia/Kolkata')::date d, sum(net) tot, count(*) cnt from public.visits
             where business_id = b and (created_at at time zone 'Asia/Kolkata')::date between p_from and p_to group by 1 having sum(net) > 0 loop
      g := case when s.gst_rate > 0 then r.tot - round(r.tot / (1 + s.gst_rate / 100), 2) else 0 end;
      perform public.acc_sales_internal(b, 'visits', r.d::text, r.d, mvis, r.tot, g, s.gst_rate, format('Sales from %s logged visit%s', r.cnt, case when r.cnt = 1 then '' else 's' end));
      refs := refs || ('visits|' || r.d); n := n + 1;
    end loop;
  end if;

  -- days that no longer have sales / payments (bill voided, payment removed)
  delete from public.acc_vouchers where business_id = b and source = any(srcs) and vdate between p_from and p_to and not ((source || '|' || source_ref) = any(refs));
  update public.acc_settings set synced_at = now() where business_id = b;
  return jsonb_build_object('entries', n, 'from', p_from, 'to', p_to);
end $$;
revoke execute on function public.acc_sync_internal(uuid, date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. recurring entries
create or replace function public.acc_recurring_run_internal(b uuid) returns int
language plpgsql security definer set search_path = public as $$
declare r record; m date; d date; key text; n int := 0; amt numeric;
begin
  for r in select * from public.acc_recurring where business_id = b and active loop
    m := date_trunc('month', greatest(r.starts, current_date - interval '12 months'))::date;
    while m <= current_date loop
      d := least(m + (r.day - 1), (m + interval '1 month - 1 day')::date); key := to_char(m, 'YYYY-MM');
      if d >= r.starts and d <= current_date and (r.ends is null or d <= r.ends) and not key = any(r.skipped)
         and not exists (select 1 from public.acc_vouchers where business_id = b and source = 'recurring' and source_ref = r.id || ':' || key) then
        amt := case when r.gst_rate > 0 then round(r.amount / (1 + r.gst_rate / 100), 2) else r.amount end;
        perform public.acc_post_internal(b, jsonb_build_object('entry', r.entry, 'date', d, 'head_id', r.head_id, 'money_id', r.money_id, 'amount', amt, 'gst_rate', r.gst_rate,
          'party', r.party, 'narration', r.name || ' (repeats monthly)', 'source', 'recurring', 'source_ref', r.id || ':' || key), r.created_by);
        n := n + 1;
      end if;
      m := (m + interval '1 month')::date;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function public.acc_recurring_run_internal(uuid) from public, anon, authenticated;

create or replace function public.acc_recurring_save(p_business uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p->>'id', '')::uuid; e text := coalesce(p->>'entry', 'expense'); h public.acc_heads; mo public.acc_heads;
begin
  if not public.can_use(p_business, 'accounting') then raise exception 'Accounts are locked for this account'; end if;
  select * into h from public.acc_heads where id = nullif(p->>'head_id', '')::uuid and business_id = p_business;
  if not found or h.kind <> e then raise exception 'Choose a % category', case e when 'income' then 'income' else 'expense' end; end if;
  select * into mo from public.acc_heads where id = nullif(p->>'money_id', '')::uuid and business_id = p_business;
  if not found or mo.class not in ('cash', 'bank', 'payable', 'receivable') then raise exception 'Choose how it is paid'; end if;
  if coalesce((p->>'amount')::numeric, 0) <= 0 then raise exception 'Enter the amount'; end if;
  if v_id is null then
    insert into public.acc_recurring (business_id, name, entry, head_id, money_id, amount, gst_rate, party, day, starts, ends, active, created_by)
    values (p_business, trim(coalesce(nullif(p->>'name', ''), h.name)), e, h.id, mo.id, (p->>'amount')::numeric, coalesce((p->>'gst_rate')::numeric, 0), coalesce(p->>'party', ''),
            coalesce((p->>'day')::int, 1), coalesce(nullif(p->>'starts', '')::date, current_date), nullif(p->>'ends', '')::date, coalesce((p->>'active')::boolean, true), auth.uid())
    returning id into v_id;
  else
    update public.acc_recurring set name = trim(coalesce(nullif(p->>'name', ''), h.name)), entry = e, head_id = h.id, money_id = mo.id, amount = (p->>'amount')::numeric,
      gst_rate = coalesce((p->>'gst_rate')::numeric, 0), party = coalesce(p->>'party', ''), day = coalesce((p->>'day')::int, 1),
      starts = coalesce(nullif(p->>'starts', '')::date, starts), ends = nullif(p->>'ends', '')::date, active = coalesce((p->>'active')::boolean, true)
    where id = v_id and business_id = p_business;
    if not found then raise exception 'Not found'; end if;
  end if;
  perform public.acc_recurring_run_internal(p_business);
  return v_id;
end $$;

create or replace function public.acc_recurring_delete(p_business uuid, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_use(p_business, 'accounting') then raise exception 'Accounts are locked for this account'; end if;
  delete from public.acc_recurring where id = p_id and business_id = p_business;   -- entries already posted stay
end $$;

-- ---------------------------------------------------------------- settings + run everything
create or replace function public.acc_settings_save(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_src text[]; old text[]; s public.acc_settings;
begin
  if not public.can_use(p_business, 'accounting') then raise exception 'Accounts are locked for this account'; end if;
  perform public.acc_setup_internal(p_business);
  select array_agg(distinct x) into v_src from jsonb_array_elements_text(coalesce(p->'sources', '[]')) x where x in ('gaming', 'pos', 'visits');
  select sources into old from public.acc_settings where business_id = p_business;
  insert into public.acc_settings (business_id) values (p_business) on conflict do nothing;
  update public.acc_settings set sources = coalesce(v_src, '{}'), auto = coalesce((p->>'auto')::boolean, auto),
    sync_from = coalesce(nullif(p->>'sync_from', '')::date, sync_from, (date_trunc('month', current_date) - interval '2 months')::date),
    gst_rate = greatest(0, least(40, coalesce((p->>'gst_rate')::numeric, gst_rate))),
    money_map = coalesce((select jsonb_object_agg(k, v) from jsonb_each_text(coalesce(p->'money_map', '{}')) as t(k, v)
                          where k in ('cash', 'upi', 'card', 'visits') and exists (select 1 from public.acc_heads h where h.id = v::uuid and h.business_id = p_business and h.class in ('cash', 'bank'))), '{}'),
    synced_at = null, updated_at = now()
  where business_id = p_business returning * into s;
  -- sources switched off: remove the entries they added
  delete from public.acc_vouchers where business_id = p_business and source = any(coalesce(old, '{}')) and not source = any(s.sources) and source in ('gaming', 'pos', 'visits');
  return public.acc_sync_internal(p_business, s.sync_from, current_date);
end $$;

-- Called when Accounts opens (and nightly): brings sales up to date and posts due recurring entries
create or replace function public.acc_auto(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.acc_settings; v jsonb := '{}'; n int;
begin
  if not public.can_use(p_business, 'accounting') then return '{}'; end if;
  select * into s from public.acc_settings where business_id = p_business;
  if found and s.auto and cardinality(s.sources) > 0 then
    v := public.acc_sync_internal(p_business, case when s.synced_at is null then coalesce(s.sync_from, current_date - 62) else greatest(coalesce(s.sync_from, current_date - 62), current_date - 62) end, current_date);
  end if;
  n := public.acc_recurring_run_internal(p_business);
  return v || jsonb_build_object('recurring', n);
end $$;

-- Full re-sync of a period (button "Refresh from bills")
create or replace function public.acc_sync(p_business uuid, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_use(p_business, 'accounting') then raise exception 'Accounts are locked for this account'; end if;
  if p_to - p_from > 800 then raise exception 'Pick a shorter period (up to 2 years)'; end if;
  return public.acc_sync_internal(p_business, p_from, least(p_to, current_date));
end $$;

create or replace function public.acc_auto_all() returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; s public.acc_settings;
begin
  for r in select a.business_id from public.acc_settings a where a.auto and cardinality(a.sources) > 0 and public.biz_open(a.business_id)
           union select distinct business_id from public.acc_recurring where active loop
    begin
      select * into s from public.acc_settings where business_id = r.business_id;
      if found and s.auto and cardinality(s.sources) > 0 then perform public.acc_sync_internal(r.business_id, greatest(coalesce(s.sync_from, current_date - 7), current_date - 7), current_date); end if;
      perform public.acc_recurring_run_internal(r.business_id); n := n + 1;
    exception when others then raise warning 'acc_auto_all %: %', r.business_id, sqlerrm; end;
  end loop;
  return n;
end $$;
revoke execute on function public.acc_auto_all() from public, anon, authenticated;

-- ---------------------------------------------------------------- 2. who owes / whom we owe
create or replace function public.acc_open_bills(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.has_perm(p_business, 'accounts') or public.is_staff()) then raise exception 'You don''t have access to accounts'; end if;
  return coalesce((select jsonb_agg(x order by x->>'date') from (
      select jsonb_build_object('src', 'gaming', 'id', id, 'no', number, 'name', coalesce(nullif(customer_name, ''), 'Walk-in'), 'phone', coalesce(customer_phone, ''),
             'date', (created_at at time zone 'Asia/Kolkata')::date, 'total', total, 'due', due, 'token', token, 'followups', followups) x
        from public.gc_bills where business_id = p_business and status in ('unpaid', 'partial') and due > 0
      union all
      select jsonb_build_object('src', 'pos', 'id', id, 'no', bill_no::text, 'name', coalesce(nullif(customer_name, ''), nullif(table_label, ''), 'Walk-in'), 'phone', customer_phone,
             'date', (created_at at time zone 'Asia/Kolkata')::date, 'total', total, 'due', due) x
        from public.pos_bills where business_id = p_business and status in ('unpaid', 'partial') and due > 0) t), '[]');
end $$;

-- ---------------------------------------------------------------- 4. cash count
create or replace function public.acc_cash_count(p_business uuid, p_head uuid, p_day date, p_counted numeric, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare h public.acc_heads; exp numeric; df numeric; dh uuid; ref text;
begin
  if not public.can_use(p_business, 'accounting') then raise exception 'Accounts are locked for this account'; end if;
  select * into h from public.acc_heads where id = p_head and business_id = p_business and class in ('cash', 'bank');
  if not found then raise exception 'Choose a cash or bank account'; end if;
  if p_day > current_date then raise exception 'You can''t count a future day'; end if;
  if p_counted is null or p_counted < 0 then raise exception 'Enter the amount you counted'; end if;
  ref := p_head || ':' || p_day;
  delete from public.acc_vouchers where business_id = p_business and source = 'cash_count' and source_ref = ref;
  select coalesce(sum(dr) - sum(cr), 0) into exp from public.acc_lines where business_id = p_business and head_id = p_head and vdate <= p_day;
  df := round(p_counted - exp, 2);
  insert into public.acc_heads (business_id, name, kind, class, system_key, sort) values (p_business, 'Cash short / excess', 'expense', 'operating', 'cash_diff', 39)
    on conflict do nothing;
  dh := public.acc_sys(p_business, 'cash_diff');
  if dh is null then select id into dh from public.acc_heads where business_id = p_business and name = 'Cash short / excess'; end if;
  if df <> 0 then
    perform public.acc_put_internal(p_business, jsonb_build_object('source', 'cash_count', 'source_ref', ref, 'date', p_day, 'vtype', 'journal', 'entry', 'adjust',
        'head_id', dh, 'money_id', p_head, 'narration', case when df < 0 then 'Short in count' else 'Extra in count' end || coalesce(': ' || nullif(trim(p_note), ''), ''),
        'taxable', abs(df), 'total', abs(df)),
      case when df < 0 then jsonb_build_array(jsonb_build_object('h', dh, 'dr', -df), jsonb_build_object('h', p_head, 'cr', -df))
           else jsonb_build_array(jsonb_build_object('h', p_head, 'dr', df), jsonb_build_object('h', dh, 'cr', df)) end);
  end if;
  insert into public.acc_cash_counts (business_id, head_id, day, expected, counted, diff, note, counted_by)
  values (p_business, p_head, p_day, exp, p_counted, df, left(coalesce(p_note, ''), 300), auth.uid())
  on conflict (business_id, head_id, day) do update set expected = excluded.expected, counted = excluded.counted, diff = excluded.diff, note = excluded.note,
    counted_by = excluded.counted_by, counted_at = now();
  return jsonb_build_object('expected', exp, 'counted', p_counted, 'diff', df);
end $$;

-- ---------------------------------------------------------------- manual entries: due date + phone, deletable automatic kinds
create or replace function public.acc_post(p_business uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_old text; v_bill text; v_src text; v_ref text;
begin
  if not public.can_use(p_business, 'accounting') then raise exception 'Accounts are locked for this account'; end if;
  perform public.acc_setup_internal(p_business);
  if nullif(p->>'id', '') is not null then
    select bill_path, source, source_ref into v_old, v_src, v_ref from public.acc_vouchers where id = (p->>'id')::uuid and business_id = p_business and source in ('manual', 'recurring');
    if not found then raise exception 'This entry was added automatically. Change it where it came from.'; end if;
  end if;
  v_bill := case when p ? 'bill_path' then nullif(p->>'bill_path', '') else v_old end;
  if v_bill is not null and (v_bill not like p_business::text || '/%' or v_bill like '%..%') then raise exception 'Bill file is not valid'; end if;
  p := p - 'source' - 'source_ref' - 'bill_path';
  if v_src = 'recurring' then p := p || jsonb_build_object('source', v_src, 'source_ref', v_ref); end if;   -- an edited monthly entry stays linked to its month
  v_id := public.acc_post_internal(p_business, p, auth.uid());
  update public.acc_vouchers set bill_path = v_bill, due_date = nullif(p->>'due_date', '')::date,
    party_phone = left(regexp_replace(coalesce(p->>'party_phone', ''), '\D', '', 'g'), 15) where id = v_id;
  return v_id;
end $$;

create or replace function public.acc_delete(p_business uuid, p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v public.acc_vouchers;
begin
  if not public.can_use(p_business, 'accounting') then raise exception 'Accounts are locked for this account'; end if;
  select * into v from public.acc_vouchers where id = p_id and business_id = p_business;
  if not found then return; end if;
  if v.source not in ('manual', 'visits', 'salary', 'recurring', 'cash_count') then raise exception 'This entry comes from your bills. Change the bill, or switch off that source in Automatic.'; end if;
  if v.source = 'recurring' then
    update public.acc_recurring set skipped = skipped || split_part(v.source_ref, ':', 2) where id::text = split_part(v.source_ref, ':', 1) and business_id = p_business;
  end if;
  if v.source = 'cash_count' then delete from public.acc_cash_counts where business_id = p_business and head_id::text || ':' || day::text = v.source_ref; end if;
  delete from public.acc_vouchers where id = p_id;
end $$;

-- execute rights
do $$ declare f text; begin
  foreach f in array array['acc_settings_save(uuid,jsonb)', 'acc_auto(uuid)', 'acc_sync(uuid,date,date)', 'acc_open_bills(uuid)', 'acc_cash_count(uuid,uuid,date,numeric,text)',
                           'acc_recurring_save(uuid,jsonb)', 'acc_recurring_delete(uuid,uuid)', 'acc_post(uuid,jsonb)', 'acc_delete(uuid,uuid)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- nightly at 02:10 IST (20:40 UTC): sales of the last week + recurring entries
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'acc-auto-nightly';
    perform cron.schedule('acc-auto-nightly', '40 20 * * *', 'select public.acc_auto_all()');
  end if;
end $$;
