-- Intern portal CRM: "Demo given" with the length of the demo. On the day the demo ends the client comes up for a follow-up by itself.
-- No message is sent to the client or the intern, and no existing client changes. Safe to run more than once.

alter table public.in_clients
  add column if not exists demo_from date,                            -- first day of the demo
  add column if not exists demo_ends date,                            -- the day to follow up: first day + length
  add column if not exists demo_done boolean not null default false;  -- followed up after the demo ended, or the client is closed
alter table public.in_clients drop constraint if exists in_clients_status_check;
alter table public.in_clients add constraint in_clients_status_check
  check (status in ('validated','demo_booked','demo_given','free_trial','followed_up','quotation','continued','dropped'));

-- same rules as before for the next follow-up date (a date set by hand wins; never a Sunday), plus the demo:
-- while it runs, the date never moves past the day it ends
create or replace function public.in_clients_follow() returns trigger
language plpgsql set search_path = public as $$
declare t date := public.in_today(); d date;
begin
  if tg_op = 'INSERT' then
    if new.next_follow is null and new.status not in ('continued','dropped') then new.next_follow := public.in_follow_after(new.status); end if;
    return new;
  end if;
  if new.demo_ends is not null and not new.demo_done then
    if new.status in ('continued','dropped') or (new.followups > old.followups and new.demo_ends <= t) then new.demo_done := true;
    elsif new.status is distinct from old.status and new.status in ('validated','demo_booked') then new.demo_from := null; new.demo_ends := null;   -- marked by mistake
    end if;
  end if;
  if new.status is distinct from old.status and new.status in ('continued','dropped') then new.next_follow := null;
  elsif new.next_follow is not distinct from old.next_follow and new.status not in ('continued','dropped')
    and (new.status is distinct from old.status or new.followups > old.followups) then
    new.next_follow := public.in_follow_after(case when new.status = 'validated' and new.followups > old.followups then 'followed_up' else new.status end);
    if new.demo_ends > t and not new.demo_done then
      d := new.demo_ends + case when extract(dow from new.demo_ends) = 0 then 1 else 0 end;
      new.next_follow := case when new.status = 'demo_given' then d else least(new.next_follow, d) end;
    end if;
  end if;
  return new;
end $$;

-- demo given to a client, for p_days days from p_from (today when empty). Calling it again changes the length.
create or replace function public.in_client_demo(p_client uuid, p_days int, p_from date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); c public.in_clients; t date := public.in_today(); f date := coalesce(p_from, public.in_today()); e date; n date;
begin
  select * into c from public.in_clients where id = p_client for update;
  if c.id is null or (not public.in_mgr() and c.person_id is distinct from me) then raise exception 'Not allowed'; end if;
  if c.status = 'continued' then raise exception 'This client has already continued'; end if;
  if p_days is null or p_days not between 1 and 90 then raise exception 'Choose a demo of 1 to 90 days'; end if;
  if f > t then raise exception 'The demo date can''t be in the future. Use "Demo booked" until it is given.'; end if;
  if f < t - 90 then raise exception 'Check the date the demo was given'; end if;
  e := f + p_days; n := greatest(e, t); n := n + case when extract(dow from n) = 0 then 1 else 0 end;
  update public.in_clients set status = 'demo_given', status_at = case when status <> 'demo_given' then now() else status_at end,
    demo_from = f, demo_ends = e, demo_done = false where id = c.id;
  update public.in_clients set next_follow = n where id = c.id returning * into c;   -- on its own, so the date is kept even when it was the same before
  insert into public.in_client_log (client_id, status, note, by_person) values (c.id, 'demo_given',
    p_days || case when p_days = 1 then ' day' else ' days' end || ' from ' || to_char(f, 'FMDD Mon') || ', ends ' || to_char(e, 'FMDD Mon'), me);
  return to_jsonb(c);
end $$;

-- the three functions below are unchanged except for the new status
create or replace function public.in_client_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); c public.in_clients; old public.in_clients; st text := nullif(p->>'status', '');
  pid uuid; adm public.in_settings; pr public.in_people;
begin
  if me is null and not mgr then raise exception 'Not allowed'; end if;
  if st is not null and st not in ('validated','demo_booked','demo_given','free_trial','followed_up','quotation','continued','dropped') then raise exception 'Unknown status'; end if;
  if nullif(p->>'source', '') is not null and p->>'source' not in ('manual','website','branditude','scale_enquiry','scale_signup','whatsapp','call','walk_in','referral','instagram','google','other') then raise exception 'Unknown source'; end if;
  if nullif(p->>'id', '') is not null then
    select * into old from public.in_clients where id = (p->>'id')::uuid for update;
    if old.id is null or (not mgr and old.person_id is distinct from me) then raise exception 'Not allowed'; end if;
  end if;
  -- a demo needs its length, so that the follow-up can come up when it ends: in_client_demo() sets this status
  if st = 'demo_given' and old.status is distinct from 'demo_given' then raise exception 'Use "Demo given" and choose how long the demo runs'; end if;
  pid := case when mgr then case when p ? 'person_id' then nullif(p->>'person_id', '')::uuid else old.person_id end else me end;
  if old.id is null then
    if coalesce(trim(p->>'name'), '') = '' then raise exception 'Enter the client name'; end if;
    insert into public.in_clients (name, phone, business, status, arrive_date, person_id, group_id, notes, source, email, city, next_follow)
    values (left(trim(p->>'name'), 120), left(regexp_replace(coalesce(p->>'phone', ''), '[^\d+]', '', 'g'), 20), left(coalesce(p->>'business', ''), 120), coalesce(st, 'validated'),
            coalesce(nullif(p->>'arrive_date', '')::date, public.in_today()), pid,
            case when mgr then nullif(p->>'group_id', '')::uuid else (select group_id from public.in_people where id = me) end, left(coalesce(p->>'notes', ''), 3000),
            coalesce(nullif(p->>'source', ''), 'manual'), left(trim(coalesce(p->>'email', '')), 160), left(trim(coalesce(p->>'city', '')), 80), nullif(p->>'next_follow', '')::date)
    returning * into c;
    insert into public.in_client_log (client_id, status, note, by_person) values (c.id, c.status, 'Added', me);
  else
    update public.in_clients set
      name = coalesce(nullif(left(trim(p->>'name'), 120), ''), name),
      phone = case when p ? 'phone' then left(regexp_replace(coalesce(p->>'phone', ''), '[^\d+]', '', 'g'), 20) else phone end,
      business = case when p ? 'business' then left(coalesce(p->>'business', ''), 120) else business end,
      arrive_date = coalesce(nullif(p->>'arrive_date', '')::date, arrive_date),
      notes = case when p ? 'notes' then left(coalesce(p->>'notes', ''), 3000) else notes end,
      source = coalesce(nullif(p->>'source', ''), source),
      email = case when p ? 'email' then left(trim(coalesce(p->>'email', '')), 160) else email end,
      city = case when p ? 'city' then left(trim(coalesce(p->>'city', '')), 80) else city end,
      next_follow = coalesce(nullif(p->>'next_follow', '')::date, next_follow),
      person_id = pid,
      group_id = case when mgr and p ? 'group_id' then nullif(p->>'group_id', '')::uuid else group_id end,
      status = coalesce(st, status),
      status_at = case when st is not null and st <> status then now() else status_at end,
      followups = case when st = 'followed_up' and status <> 'followed_up' then followups + 1 else followups end,
      continued_at = case when st = 'continued' and status <> 'continued' then now() when st is not null and st <> 'continued' then null else continued_at end
    where id = old.id returning * into c;
    if c.status <> old.status then insert into public.in_client_log (client_id, status, note, by_person) values (c.id, c.status, left(coalesce(p->>'log_note', ''), 500), me); end if;
  end if;
  -- WhatsApp to the admin when a client continues with Branditude
  if c.status = 'continued' and (old.id is null or old.status <> 'continued') then
    select * into adm from public.in_settings where id = 1; select * into pr from public.in_people where id = c.person_id;
    perform public.in_wa('in_client_won', adm.admin_phone, array[public.in_first(adm.admin_name), c.name || case when c.business <> '' then ' (' || c.business || ')' else '' end,
      coalesce(pr.name, 'Branditude team'), coalesce(nullif(c.phone, ''), '—'), to_char(public.in_today(), 'DD Mon YYYY')]);
  end if;
  return to_jsonb(c);
end $$;

create or replace function public.in_client_followup(p_client uuid, p_note text default '', p_next date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); c public.in_clients;
begin
  select * into c from public.in_clients where id = p_client for update;
  if c.id is null or (not public.in_mgr() and c.person_id is distinct from me) then raise exception 'Not allowed'; end if;
  update public.in_clients set followups = followups + 1,
    status = case when (status in ('validated','demo_booked','free_trial') or (status = 'demo_given' and demo_ends <= public.in_today())) then 'followed_up' else status end,
    status_at = case when (status in ('validated','demo_booked','free_trial') or (status = 'demo_given' and demo_ends <= public.in_today())) then now() else status_at end
   where id = p_client returning * into c;
  if p_next is not null then update public.in_clients set next_follow = p_next where id = p_client returning * into c;
  elsif c.status in ('continued','dropped') then update public.in_clients set next_follow = null where id = p_client returning * into c; end if;
  -- a follow-up after the sale is a 'note', so it can't move the sale to another week of the challenge
  insert into public.in_client_log (client_id, status, note, by_person) values (c.id, case when c.status = 'continued' then 'note' else c.status end,
    'Follow-up #' || c.followups || case when coalesce(p_note, '') <> '' then ': ' || left(p_note, 400) else '' end, me);
  return to_jsonb(c);
end $$;

create or replace function public.in_quote_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); c public.in_clients; l jsonb; out jsonb := '[]'; sub numeric := 0; disc numeric := 0; disc_base numeric := 0;
  nm text; pr numeric; st numeric; ph text := regexp_replace(coalesce(p->>'to_phone', ''), '[^0-9+]', '', 'g'); per text; qty int; cp jsonb; gst numeric; tot numeric; q public.in_quotes; pkg uuid;
begin
  if me is null and not mgr then raise exception 'Not allowed'; end if;
  if coalesce(trim(p->>'to_name'), '') = '' then raise exception 'Enter the customer''s name'; end if;
  if length(regexp_replace(ph, '\D', '', 'g')) = 10 then ph := '+91' || regexp_replace(ph, '\D', '', 'g'); end if;
  if ph !~ '^\+?[0-9]{10,13}$' then raise exception 'Enter the customer''s 10-digit mobile number'; end if;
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
  insert into public.in_quotes (client_id, to_name, to_phone, to_business, lines, coupon, subtotal, discount, gst, total, valid_till, note, by_person)
  values (c.id, left(trim(p->>'to_name'), 120), ph, left(trim(coalesce(p->>'to_business', '')), 160), out, coalesce(cp->>'code', ''), sub, disc, gst, tot,
          coalesce(nullif(p->>'valid_till', '')::date, public.in_today() + 15), left(coalesce(p->>'note', ''), 1000), me)
  returning * into q;
  if c.id is not null and c.status in ('validated','demo_booked','demo_given','free_trial','followed_up') then
    update public.in_clients set status = 'quotation', status_at = now() where id = c.id;
    insert into public.in_client_log (client_id, status, note, by_person) values (c.id, 'quotation', 'Quotation #' || q.no || ' · ₹' || q.total, me);
  end if;
  return to_jsonb(q);
end $$;

revoke execute on function public.in_client_demo(uuid, int, date) from public, anon;
grant execute on function public.in_client_demo(uuid, int, date) to authenticated;
