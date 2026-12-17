-- Demo accounts for sales demos (17 Dec 2026).
-- admin_demo_setup(email, kind) turns an existing login into a lifetime (everything unlocked, never expires) demo business
-- and fills it with realistic sample data. kind: retail | cafe | coaching | school | gaming.
-- Running it again wipes that demo business's sample data and loads it fresh (dates move to "now").
-- Safety: it only ever wipes a business marked is_demo, or a business with no customers and no students yet.
-- Runs from the Supabase SQL editor (no signed-in user) or by Branditude staff.

alter table public.businesses add column if not exists is_demo boolean not null default false;

create or replace function public.demo_wipe(b uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t text; pass int; left_ int;
  tabs text[] := array['gc_items','gc_payments','gc_membership_uses','gc_memberships','gc_bills','gc_sessions','gc_bookings','gc_lp_segments','gc_intervals',
    'gc_expenses','gc_cash_days','gc_stock_counts','gc_products','gc_rules','gc_stations',
    'cl_marks','cl_tests','cl_attendance','sc_credits','sc_remarks','sc_certs','sc_transport','sc_concessions','cl_payments','cl_fees','cl_enrolments',
    'sc_posts','cl_enquiries','cl_students','cl_batches','sc_fee_heads','sc_routes','sc_years',
    'order_items','table_calls','orders','pos_voids','pos_bills','menu_items','menu_categories','dining_tables','inv_moves','inv_lots','inv_recipes','inv_purchases','inv_items','inv_vendors',
    'salary_slips','salary_adjustments','staff_advances','attendance','staff','holidays',
    'acc_lines','acc_vouchers','points_ledger','feedback','visits','coupons','reminders','customers'];
begin
  for pass in 1..4 loop
    left_ := 0;
    foreach t in array tabs loop
      if to_regclass('public.' || t) is null then continue; end if;
      begin execute format('delete from public.%I where business_id = $1', t) using b;
      exception when others then left_ := left_ + 1; end;
    end loop;
    exit when left_ = 0;
  end loop;
end $$;
revoke execute on function public.demo_wipe(uuid) from public, anon, authenticated;

create or replace function public.admin_demo_setup(p_email text, p_kind text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid; b uuid; v_cat uuid; v_pkg uuid; v_name text; v_city text := 'Nagpur'; k text := lower(trim(p_kind));
  fn text[] := array['Aarav','Priya','Rohan','Sneha','Vikram','Ananya','Kunal','Pooja','Arjun','Neha','Rahul','Isha','Siddharth','Kavya','Aditya','Riya',
                     'Manish','Shruti','Yash','Tanvi','Harsh','Diya','Nikhil','Meera','Varun','Anjali','Karan','Simran','Om','Aditi','Pranav','Sakshi'];
  ln text[] := array['Sharma','Patil','Deshmukh','Agrawal','Joshi','Kulkarni','Jain','Gupta','Wankhede','Mehta','Thakre','Bhoyar','Khandelwal','Rathi','Verma','Shinde'];
  c record; i int; j int; n int; d date; ts timestamptz; amt numeric; cid uuid; x uuid; y uuid; arr uuid[]; arr2 uuid[]; nm text; ph text; items jsonb; sub numeric; t numeric;
begin
  if auth.uid() is not null and not public.is_staff() then raise exception 'Not allowed'; end if;
  if k not in ('retail','cafe','coaching','school','gaming') then raise exception 'Kind must be retail, cafe, coaching, school or gaming'; end if;
  perform setseed(0.42);

  select id into v_uid from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_uid is null then raise exception 'No login with email %. Create it first (Supabase → Authentication → Add user, tick Auto Confirm).', p_email; end if;

  select id into v_cat from public.categories where slug = case k when 'retail' then 'retail-boutique' when 'cafe' then 'cafe-restaurant'
    when 'coaching' then 'coaching-education' when 'school' then 'school' else 'gaming-club' end;
  select id into v_pkg from public.packages where slug = case k when 'retail' then 'pro' when 'cafe' then 'pro' when 'coaching' then 'coaching-pro'
    when 'school' then 'school-pro' else 'game-club-pro' end;
  v_name := case k when 'retail' then 'Shree Fashion Hub' when 'cafe' then 'Brew & Bite Café' when 'coaching' then 'Bright Future Classes'
    when 'school' then 'Little Scholars Public School' else 'Level Up Gaming Lounge' end;

  select bm.business_id into b from public.business_members bm where bm.user_id = v_uid and bm.role = 'owner' limit 1;
  if b is null then
    insert into public.businesses (slug, name, owner_id, email, package_id, billing, status, lifetime, category_id, city, is_demo)
    values (regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g') || '-demo-' || substr(md5(random()::text), 1, 4), v_name, v_uid, lower(trim(p_email)),
            v_pkg, 'monthly', 'active', true, v_cat, v_city, true) returning id into b;
    insert into public.business_members (business_id, user_id, role) values (b, v_uid, 'owner');
    insert into public.wa_wallets (business_id, balance) values (b, 0) on conflict do nothing;
  else
    if not (select is_demo from public.businesses where id = b)
       and (exists (select 1 from public.customers where business_id = b) or exists (select 1 from public.cl_students where business_id = b)) then
      raise exception 'This login already runs a business with real data. Use a fresh login for the demo.';
    end if;
  end if;
  update public.profiles set role = 'business' where id = v_uid and role = 'customer';
  update public.businesses set name = v_name, category_id = v_cat, package_id = v_pkg, status = 'active', lifetime = true, subscription_ends = null,
         needs_setup = false, is_demo = true, city = v_city, locality = 'Dharampeth', phone = '919876500000',
         google_review_link = 'https://search.google.com/local/writereview?placeid=demo',
         description = case k when 'retail' then 'Trendy ethnic and western wear for the whole family.' when 'cafe' then 'Specialty coffee, shakes and all-day snacks.'
           when 'coaching' then 'Maths and Science coaching for Class 8 to 12, JEE and NEET foundation.' when 'school' then 'CBSE school from Nursery to Class 10.'
           else 'PS5, pool and snooker lounge with snacks and tournaments.' end,
         services = case k when 'retail' then 'kurtis, sarees, jeans, kids wear' when 'cafe' then 'cold coffee, pizza, sandwiches, shakes, birthday parties'
           when 'coaching' then 'maths tuition, science tuition, jee foundation, neet foundation' when 'school' then 'cbse school, nursery admission, school bus'
           else 'ps5 gaming, pool table, snooker, gaming tournaments' end
   where id = b;

  perform public.demo_wipe(b);

  ---------------------------------------------------------------- common: loyalty, customers, visits, feedback, offers, staff
  insert into public.loyalty_programs (business_id, enabled, name, stamps, theme, points_enabled) values (b, true,
    case k when 'cafe' then 'Brew Club Card' when 'retail' then 'Shree Style Card' when 'gaming' then 'Gamer Pass' else 'Loyalty card' end, 8, 'saffron', false)
    on conflict (business_id) do update set enabled = true, name = excluded.name, stamps = 8;
  delete from public.loyalty_rewards where business_id = b;
  insert into public.loyalty_rewards (business_id, visit_no, type, value, note) values
    (b, 1, 'percent', 10, 'Welcome offer: 10% off'), (b, 4, 'flat', 100, '₹100 off'), (b, 8, 'free', 300, 'Free item worth up to ₹300');

  for i in 1..30 loop
    nm := fn[1 + (i - 1) % array_length(fn, 1)] || ' ' || ln[1 + (i * 7) % array_length(ln, 1)];
    ph := '9198' || lpad((76500000 + i * 137)::text, 8, '0');
    insert into public.customers (business_id, name, phone, birthday, tags, review_status, created_at)
    values (b, nm, ph, (date '1990-01-01' + (i * 211) % 9000), case when i % 5 = 0 then array['VIP'] when i % 7 = 0 then array['Corporate'] else '{}' end,
            case when i % 3 = 0 then 'reviewed' when i % 3 = 1 then 'requested' else 'none' end, now() - ((95 - i * 2) || ' days')::interval)
    returning id into cid;
    if k in ('retail', 'cafe', 'gaming') then
      n := case when i <= 6 then 7 + i % 3 when i <= 18 then 2 + i % 4 else 1 end;          -- regulars, occasional, one-timers
      for j in 1..n loop
        ts := now() - (((i * 13 + j * 9) % (case when i > 24 then 80 else 55 end)) || ' days')::interval - ((i + j) % 9 || ' hours')::interval;
        amt := case k when 'retail' then 600 + ((i * 37 + j * 53) % 30) * 100 when 'cafe' then 180 + ((i * 17 + j * 29) % 25) * 20 else 200 + ((i * 11 + j * 7) % 12) * 50 end;
        insert into public.visits (business_id, customer_id, gross, discount, net, loyalty_visit, created_at)
        values (b, cid, amt, case when j = 1 then round(amt * 0.1) else 0 end, amt - case when j = 1 then round(amt * 0.1) else 0 end, j, ts);
      end loop;
    end if;
  end loop;
  update public.customers cu set visits = s.n, spend = s.sp, last_visit = s.lv, stamps = s.n % 8, cards_completed = s.n / 8
    from (select customer_id, count(*) n, sum(net) sp, max(created_at) lv from public.visits where business_id = b group by customer_id) s
   where cu.id = s.customer_id;

  insert into public.coupons (business_id, code, title, type, value, max_discount, min_bill, expiry, usage_limit, used, active, show_to_customers) values
    (b, 'WELCOME10', 'Welcome offer', 'percent', 10, 200, 300, current_date + 60, 0, 14, true, true),
    (b, 'WEEKEND150', 'Weekend special', 'flat', 150, 0, 999, current_date + 5, 100, 23, true, true),
    (b, 'BDAY20', 'Birthday treat', 'percent', 20, 500, 0, current_date + 120, 0, 6, true, false);

  insert into public.feedback (business_id, customer_id, rating, tags, text, name, source, status, opened_google, created_at)
  select b, cu.id, r.rating, r.tags, r.txt, cu.name, 'counter', case when r.rating >= 4 then 'happy' when r.n % 2 = 0 then 'resolved' else 'open' end, r.rating >= 4,
         now() - (r.n * 3 || ' days')::interval
    from (values (1, 5, array['Service'], 'Loved it, will come again!'), (2, 5, array['Quality'], ''), (3, 4, array['Price'], 'Good, slightly crowded on weekends'),
                 (4, 2, array['Waiting time'], 'Had to wait 20 minutes'), (5, 5, array['Staff'], 'Staff was very helpful'), (6, 3, array['Cleanliness'], 'Washroom needs attention'),
                 (7, 5, '{}'::text[], ''), (8, 1, array['Billing'], 'Charged twice, please check'), (9, 4, '{}'::text[], 'Nice place')) r(n, rating, tags, txt)
    join lateral (select id, name from public.customers where business_id = b order by created_at offset r.n limit 1) cu on true;

  insert into public.reminders (business_id, text, due, done) values
    (b, 'Call back customers who gave 1–2 stars', current_date, false), (b, 'Print new review QR standee', current_date + 2, false), (b, 'Plan Diwali offer', current_date - 3, true);

  insert into public.att_settings (business_id, geo_on, geo_lat, geo_lng, geo_radius, qr_dynamic) values (b, true, 21.1458, 79.0882, 150, true)
    on conflict (business_id) do update set geo_on = true, geo_lat = 21.1458, geo_lng = 79.0882, qr_dynamic = true;
  for i in 1..5 loop
    insert into public.staff (business_id, name, phone, designation, pay_type, pay_rate, shift_start, shift_end, weekly_off, joined_on, sort, rules)
    values (b, (array['Ramesh Yadav','Sunita Pawar','Imran Shaikh','Kiran Bhagat','Deepak Meshram'])[i], '91987650' || lpad((1000 + i)::text, 4, '0'),
            case k when 'cafe' then (array['Manager','Chef','Barista','Waiter','Cleaner'])[i] when 'retail' then (array['Store manager','Cashier','Sales','Sales','Helper'])[i]
              when 'gaming' then (array['Manager','Counter','Floor staff','Floor staff','Cleaner'])[i] else (array['Admin','Accountant','Office staff','Peon','Driver'])[i] end,
            'monthly', (array[22000,14000,12000,11000,9000])[i], time '10:00', time '19:00', array[1], current_date - 400 + i * 30, i,
            case when i = 1 then '{"geo_exempt": true}'::jsonb else '{}'::jsonb end)
    returning id into x;
    for j in 0..(extract(day from current_date)::int - 1) loop
      d := date_trunc('month', current_date)::date + j;
      continue when extract(dow from d) = 1;                                        -- weekly off: Monday
      insert into public.attendance (business_id, staff_id, day, check_in, check_out, mark, source)
      values (b, x, d,
              case when (i + j) % 11 = 0 then null else (d + time '10:00' + ((i * 7 + j * 3) % 25 || ' minutes')::interval) at time zone 'Asia/Kolkata' end,
              case when (i + j) % 11 = 0 or d = current_date then null else (d + time '19:05' + ((i + j) % 30 || ' minutes')::interval) at time zone 'Asia/Kolkata' end,
              case when (i + j) % 11 = 0 then 'absent' else 'present' end, 'qr')
      on conflict do nothing;
    end loop;
  end loop;

  ---------------------------------------------------------------- café & restaurant
  if k = 'cafe' then
    insert into public.menu_settings (business_id, ordering_on, gst_rate, service_charge) values (b, true, 5, 0)
      on conflict (business_id) do update set ordering_on = true, gst_rate = 5;
    for i in 1..8 loop insert into public.dining_tables (business_id, label, sort, section) values (b, 'T' || i, i, case when i <= 5 then 'Inside' else 'Outside' end); end loop;
    for c in select * from (values
      (1, 'Hot Coffee', 'Cappuccino', 160, 'veg', true), (1, 'Hot Coffee', 'Café Latte', 170, 'veg', false), (1, 'Hot Coffee', 'Hazelnut Mocha', 190, 'veg', false),
      (2, 'Cold Coffee & Shakes', 'Classic Cold Coffee', 180, 'veg', true), (2, 'Cold Coffee & Shakes', 'Oreo Shake', 210, 'veg', true), (2, 'Cold Coffee & Shakes', 'KitKat Shake', 220, 'veg', false),
      (3, 'Snacks', 'Peri Peri Fries', 140, 'veg', true), (3, 'Snacks', 'Cheese Garlic Bread', 160, 'veg', false), (3, 'Snacks', 'Chicken Nuggets', 210, 'nonveg', false),
      (4, 'Sandwiches & Burgers', 'Paneer Tikka Sandwich', 190, 'veg', false), (4, 'Sandwiches & Burgers', 'Crispy Veg Burger', 170, 'veg', false), (4, 'Sandwiches & Burgers', 'Chicken Burger', 230, 'nonveg', true),
      (5, 'Pizza', 'Margherita Pizza', 260, 'veg', false), (5, 'Pizza', 'Farmhouse Pizza', 320, 'veg', true), (5, 'Pizza', 'BBQ Chicken Pizza', 360, 'nonveg', false),
      (6, 'Desserts', 'Brownie with Ice Cream', 180, 'veg', true), (6, 'Desserts', 'Blueberry Cheesecake', 220, 'veg', false)) m(s, cat, item, price, ft, best) loop
      select id into x from public.menu_categories where business_id = b and name = c.cat;
      if x is null then insert into public.menu_categories (business_id, name, sort) values (b, c.cat, c.s) returning id into x; end if;
      insert into public.menu_items (business_id, category_id, name, price, food_type, bestseller, sort) values (b, x, c.item, c.price, c.ft, c.best, c.s);
    end loop;
    n := 0;
    for i in 0..29 loop
      for j in 1..(4 + (i * 3) % 5) loop
        n := n + 1;
        select jsonb_agg(jsonb_build_object('id', mi.id, 'name', mi.name, 'qty', q.qty, 'price', mi.price, 'amount', mi.price * q.qty)), sum(mi.price * q.qty) into items, sub
          from (select * from public.menu_items where business_id = b order by md5(id::text || n::text) limit 2 + n % 3) mi
          cross join lateral (select 1 + (n + length(mi.name)) % 2 qty) q;
        ts := (current_date - i + time '10:00' + ((j * 97 + i * 13) % (case when i = 0 then greatest(20, (extract(epoch from (now() at time zone 'Asia/Kolkata') - (current_date + time '10:00')) / 60)::int - 5) else 720 end) || ' minutes')::interval) at time zone 'Asia/Kolkata';
        continue when ts > now();
        t := round(sub * 1.05);
        insert into public.pos_bills (business_id, bill_no, table_label, kind, items, subtotal, tax_rate, tax, round_off, total, paid, due, payments, status,
                                      customer_name, channel, commission, payout, created_at)
        values (b, n, case when n % 6 = 0 then '' else 'T' || (1 + n % 8) end, case when n % 6 = 0 then 'delivery' else 'dine_in' end, items, sub,
                case when n % 6 = 0 then 0 else 5 end, case when n % 6 = 0 then 0 else t - sub end, 0, case when n % 6 = 0 then sub else t end,
                case when n % 6 = 0 then sub else t end, 0,
                jsonb_build_array(jsonb_build_object('mode', (array['upi','cash','card','upi'])[1 + n % 4], 'amount', case when n % 6 = 0 then sub else t end, 'at', ts)),
                'paid', case when n % 6 = 0 then (array['Zomato order','Swiggy order'])[1 + n % 2] else '' end,
                case when n % 6 = 0 then (array['zomato','swiggy'])[1 + n % 2] end,
                case when n % 6 = 0 then round(sub * 0.25 * 1.18) else 0 end, case when n % 6 = 0 then sub - round(sub * 0.25 * 1.18) else 0 end, ts);
      end loop;
    end loop;
    -- two orders on the kitchen board right now
    for i in 1..2 loop
      insert into public.orders (business_id, order_no, table_id, table_label, status, total, item_count, token, source, kind, created_at)
      values (b, 9000 + i, (select id from public.dining_tables where business_id = b and label = 'T' || (i + 2)), 'T' || (i + 2), 'preparing', 0, 0, md5(random()::text), 'pos', 'dine_in', now() - (i * 6 || ' minutes')::interval) returning id into x;
      insert into public.order_items (order_id, business_id, item_id, name, price, qty, food_type)
      select x, b, id, name, price, 1, food_type from public.menu_items where business_id = b order by md5(id::text || i::text) limit 3;
      update public.orders set total = (select sum(price * qty) from public.order_items where order_id = x), item_count = 3 where id = x;
    end loop;
    insert into public.inv_items (business_id, name, unit, category, qty, min_qty, cost) values
      (b, 'Coffee beans', 'kg', 'Beverages', 3.5, 2, 1100), (b, 'Milk', 'l', 'Dairy', 8, 15, 60), (b, 'Mozzarella cheese', 'kg', 'Dairy', 1.2, 2, 480),
      (b, 'Pizza base', 'pcs', 'Bakery', 24, 10, 25), (b, 'Burger buns', 'pcs', 'Bakery', 30, 12, 8), (b, 'French fries (frozen)', 'kg', 'Frozen', 6, 4, 160),
      (b, 'Chicken nuggets', 'kg', 'Frozen', 1, 2, 420), (b, 'Oreo biscuits', 'pack', 'Dry store', 12, 6, 30), (b, 'Takeaway cups', 'pcs', 'Packaging', 180, 100, 4);
  end if;

  ---------------------------------------------------------------- coaching & school (both use the classes module)
  if k in ('coaching', 'school') then
    if k = 'school' then
      insert into public.sc_years (business_id, name, starts, ends, current) values (b, '2026-27', date '2026-04-01', date '2027-03-31', true) returning id into y;
      insert into public.cl_settings (business_id, due_day, upi_id, classes, school, adv_on, adv_tiers)
      values (b, 10, 'littlescholars@upi', array['Nursery','LKG','UKG','1','2','3','4','5','6','7','8','9','10'],
              '{"board":"CBSE","affiliation_no":"1130XXX","school_code":"DEMO01","principal":"Mrs. Anjali Deshpande","terms":["Term 1","Term 2"]}'::jsonb,
              true, '[{"months":2,"pct":1},{"months":3,"pct":2},{"months":6,"pct":5},{"months":12,"pct":11}]'::jsonb)
      on conflict (business_id) do update set due_day = 10, upi_id = excluded.upi_id, classes = excluded.classes, school = excluded.school, adv_on = true, adv_tiers = excluded.adv_tiers;
      insert into public.sc_fee_heads (business_id, year_id, name, amount, months, classes, sort) values
        (b, y, 'Tuition fee', 3200, array[4,5,6,7,8,9,10,11,12,1,2,3], '{}', 1), (b, y, 'Annual charges', 6000, '{}', '{}', 2),
        (b, y, 'Exam fee', 800, array[9,2], '{}', 3);
      foreach nm in array array['5 A','5 B','6 A','7 A','8 A','9 A','10 A'] loop
        insert into public.cl_batches (business_id, name, teacher, room, days, start_time, end_time, fee_amount, fee_cycle, capacity, year_id, class_name, section)
        values (b, 'Class ' || nm, (array['Mrs. Kale','Mr. Rao','Ms. Fernandes','Mrs. Bhosale','Mr. Qureshi'])[1 + length(nm) % 5], 'Room ' || (10 + ascii(split_part(nm, ' ', 2))),
                array[1,2,3,4,5,6], time '08:00', time '13:30', 0, 'monthly', 40, y, split_part(nm, ' ', 1), split_part(nm, ' ', 2));
      end loop;
      insert into public.sc_routes (business_id, name, vehicle_no, driver_name, driver_phone, stops, months) values
        (b, 'Route 1: Dharampeth – Civil Lines', 'MH31 AB 1234', 'Sanjay Thakur', '919876511111', '[{"name":"Dharampeth","fee":1200},{"name":"Civil Lines","fee":1000}]', array[4,5,6,7,8,9,10,11,12,1,2,3]),
        (b, 'Route 2: Manish Nagar – Sonegaon', 'MH31 CD 5678', 'Prakash Gaikwad', '919876522222', '[{"name":"Manish Nagar","fee":1400},{"name":"Sonegaon","fee":1200}]', array[4,5,6,7,8,9,10,11,12,1,2,3]);
    else
      insert into public.cl_settings (business_id, due_day, upi_id) values (b, 7, 'brightfuture@upi')
        on conflict (business_id) do update set due_day = 7, upi_id = excluded.upi_id;
      insert into public.cl_batches (business_id, name, subject, teacher, room, days, start_time, end_time, fee_amount, fee_cycle, capacity) values
        (b, 'Class 10 Maths', 'Maths', 'Mr. Joshi', 'Room 1', array[1,3,5], time '16:00', time '17:30', 1800, 'monthly', 30),
        (b, 'Class 10 Science', 'Science', 'Ms. Iyer', 'Room 2', array[2,4,6], time '16:00', time '17:30', 1800, 'monthly', 30),
        (b, 'Class 12 Physics (JEE)', 'Physics', 'Mr. Khan', 'Room 1', array[1,3,5], time '18:00', time '19:30', 7500, 'quarterly', 25),
        (b, 'NEET Foundation Biology', 'Biology', 'Dr. Patil', 'Room 3', array[2,4,6], time '18:00', time '19:30', 2500, 'monthly', 25),
        (b, 'Class 8 Maths & Science', 'Maths', 'Ms. Iyer', 'Room 2', array[1,3,5], time '15:00', time '16:00', 1200, 'monthly', 20);
    end if;

    select array_agg(id order by name) into arr from public.cl_batches where business_id = b;
    for i in 1..(case when k = 'school' then 42 else 28 end) loop
      insert into public.cl_students (business_id, name, grade, school, dob, gender, parent_name, father_name, mother_name, parent_phone, address, joined, status)
      values (b, fn[1 + (i * 5) % array_length(fn, 1)] || ' ' || ln[1 + (i * 3) % array_length(ln, 1)],
              case when k = 'school' then (select class_name from public.cl_batches where id = arr[1 + (i - 1) % array_length(arr, 1)])
                   else (array['8','10','10','12','11'])[1 + i % 5] end,
              case when k = 'school' then '' else (array['Bhavan''s','Centre Point','St. Joseph''s','Somalwar','DPS'])[1 + i % 5] end,
              date '2010-06-01' + (i * 97) % 2500, case when i % 2 = 0 then 'F' else 'M' end,
              'Mr. ' || fn[1 + (i * 11) % array_length(fn, 1)] || ' ' || ln[1 + (i * 3) % array_length(ln, 1)],
              fn[1 + (i * 11) % array_length(fn, 1)] || ' ' || ln[1 + (i * 3) % array_length(ln, 1)], fn[1 + (i * 13 + 1) % array_length(fn, 1)] || ' ' || ln[1 + (i * 3) % array_length(ln, 1)],
              '9197' || lpad((65400000 + i * 211)::text, 8, '0'), 'Nagpur', case when k = 'school' then date '2026-04-01' else current_date - 100 + i end,
              case when i = 5 then 'paused' else 'active' end)
      returning id into x;
      insert into public.cl_enrolments (business_id, student_id, batch_id, fee_amount, starts, roll_no)
      select b, x, id, fee_amount, case when k = 'school' then date '2026-04-01' else date_trunc('month', current_date - 85)::date end, (i - 1) / array_length(arr, 1) + 1
        from public.cl_batches where id = arr[1 + (i - 1) % array_length(arr, 1)];
      if k = 'coaching' and i % 4 = 0 then
        insert into public.cl_enrolments (business_id, student_id, batch_id, fee_amount, starts)
        values (b, x, arr[1 + i % array_length(arr, 1)], (select fee_amount * 0.9 from public.cl_batches where id = arr[1 + i % array_length(arr, 1)]), date_trunc('month', current_date - 85)::date)
        on conflict do nothing;
      end if;
    end loop;

    perform public.cl_fees_run_internal(b);

    -- payments: older fees mostly paid, this month about half, a few students behind
    n := 0;
    for c in select s.id sid, s.name, row_number() over (order by s.created_at) rn from public.cl_students s where s.business_id = b loop
      select coalesce(jsonb_agg(jsonb_build_object('fee_id', f.id, 'title', f.title, 'amount', f.amount - f.discount) order by f.due_date), '[]'), coalesce(sum(f.amount - f.discount), 0)
        into items, amt
        from public.cl_fees f where f.student_id = c.sid and f.status = 'due'
         and (f.due_date < date_trunc('month', current_date) or c.rn % 2 = 0) and c.rn % 7 <> 3;
      continue when amt <= 0;
      n := n + 1;
      insert into public.cl_payments (business_id, student_id, receipt_no, amount, mode, allocations, paid_on)
      values (b, c.sid, n, amt, (array['upi','cash','upi','online'])[1 + n % 4], items, current_date - (n % 20));
      update public.cl_fees f set paid = f.amount - f.discount, status = 'paid'
       where f.id in (select (e->>'fee_id')::uuid from jsonb_array_elements(items) e);
    end loop;

    -- attendance for the last 15 class days
    for i in 1..21 loop
      d := current_date - i;
      continue when extract(dow from d) = 0;
      insert into public.cl_attendance (business_id, batch_id, student_id, day, status)
      select b, en.batch_id, en.student_id, d, case when (abs(hashtext(en.student_id::text || d::text)) % 100) < 88 then 'P'
                                                 when (abs(hashtext(en.student_id::text || d::text)) % 100) < 95 then 'A' else 'L' end
        from public.cl_enrolments en join public.cl_batches bt on bt.id = en.batch_id
       where en.business_id = b and en.active and extract(dow from d)::int = any(bt.days)
      on conflict do nothing;
    end loop;

    -- tests and marks
    for c in select id, name from public.cl_batches where business_id = b loop
      insert into public.cl_tests (business_id, batch_id, name, subject, test_date, max_marks, term)
      values (b, c.id, case when k = 'school' then 'Unit Test 2' else 'Weekly Test 6' end, case when k = 'school' then 'Maths' else split_part(c.name, ' ', 3) end,
              current_date - 9, case when k = 'school' then 40 else 50 end, case when k = 'school' then 'Term 1' else '' end) returning id into x;
      insert into public.cl_marks (test_id, student_id, business_id, marks, absent)
      select x, en.student_id, b, case when k = 'school' then 18 + abs(hashtext(en.student_id::text)) % 23 else 22 + abs(hashtext(en.student_id::text)) % 29 end,
             abs(hashtext(en.student_id::text || 'a')) % 20 = 0
        from public.cl_enrolments en where en.batch_id = c.id;
    end loop;

    insert into public.cl_enquiries (business_id, name, phone, parent_name, grade, interest, source, status, next_follow, demo_date, notes) values
      (b, 'Ishaan Wagh', '919765411111', 'Mr. Wagh', case when k = 'school' then 'Nursery' else '9' end, case when k = 'school' then 'Admission 2027-28' else 'Maths' end, 'google', 'new', current_date, null, ''),
      (b, 'Myra Bansal', '919765422222', 'Mrs. Bansal', case when k = 'school' then '1' else '11' end, case when k = 'school' then 'Admission + bus' else 'JEE Physics' end, 'instagram', 'follow_up', current_date + 1, null, 'Asked about fees'),
      (b, 'Reyansh Tiwari', '919765433333', 'Mr. Tiwari', case when k = 'school' then 'LKG' else '10' end, 'Science', 'referral', 'demo', current_date + 2, current_date + 2, 'Referred by Aarav''s parents'),
      (b, 'Kiara Lokhande', '919765444444', 'Mrs. Lokhande', '5', 'All subjects', 'walk_in', 'lost', null, null, 'Chose another option'),
      (b, 'Vihaan Chouhan', '919765455555', 'Mr. Chouhan', case when k = 'school' then 'UKG' else '12' end, 'NEET Biology', 'whatsapp', 'follow_up', current_date - 1, null, 'Call in the evening');

    if k = 'school' then
      insert into public.sc_posts (business_id, kind, batch_ids, subject, title, body, due_date) values
        (b, 'homework', array[arr[1]], 'Maths', 'Exercise 4.2, questions 1–10', 'Write neatly in the homework notebook.', current_date + 1),
        (b, 'homework', array[arr[2]], 'English', 'Write a paragraph on "My Favourite Festival"', '150 words.', current_date + 2),
        (b, 'circular', '{}', '', 'Annual Sports Day on 10 January', 'All students to report in sports uniform at 7:30 am. Parents are welcome.', null),
        (b, 'circular', '{}', '', 'Winter holidays: 25 Dec to 1 Jan', 'School reopens on 2 January.', null);
    end if;
  end if;

  ---------------------------------------------------------------- gaming club
  if k = 'gaming' then
    insert into public.gc_settings (business_id, upi_id, bill_prefix, round_minutes, min_minutes) values (b, 'levelup@upi', 'LU', 5, 30)
      on conflict (business_id) do update set upi_id = excluded.upi_id, bill_prefix = 'LU';
    insert into public.gc_stations (business_id, name, type, rate, included_players, extra_player_rate, sort) values
      (b, 'PS5 – 1', 'PS5', 120, 2, 40, 1), (b, 'PS5 – 2', 'PS5', 120, 2, 40, 2), (b, 'PS5 – 3 (VIP room)', 'PS5', 180, 2, 50, 3),
      (b, 'Pool Table 1', 'Pool', 200, 2, 0, 4), (b, 'Pool Table 2', 'Pool', 200, 2, 0, 5), (b, 'Snooker', 'Snooker', 300, 2, 0, 6);
    insert into public.gc_rules (business_id, name, station_type, days, start_time, end_time, mode, value, priority)
    values (b, 'Happy hour (weekdays 12–4)', '', array[1,2,3,4,5], time '12:00', time '16:00', 'percent', 20, 1);
    insert into public.gc_products (business_id, name, category, price, cost, stock, track_stock, low_stock) values
      (b, 'Coke 300 ml', 'Drinks', 40, 25, 48, true, 12), (b, 'Red Bull', 'Drinks', 125, 95, 9, true, 10), (b, 'Maggi', 'Snacks', 70, 25, 40, true, 10),
      (b, 'Cheese Fries', 'Snacks', 120, 45, 0, false, 0), (b, 'Lays', 'Snacks', 20, 15, 60, true, 15), (b, 'Cold Coffee', 'Drinks', 90, 30, 0, false, 0);
    n := 0;
    for i in 0..29 loop
      for j in 1..(5 + (i * 7) % 6) loop
        n := n + 1;
        select id, name, type, rate into c from public.gc_stations where business_id = b order by sort offset (n * 5) % 6 limit 1;
        select id, name, phone into x, nm, ph from public.customers where business_id = b order by created_at offset (n * 7) % 30 limit 1;
        ts := (current_date - i + time '10:00' + ((j * 83 + i * 17) % (case when i = 0 then greatest(20, (extract(epoch from (now() at time zone 'Asia/Kolkata') - (current_date + time '10:00')) / 60)::int - 125) else 720 end) || ' minutes')::interval) at time zone 'Asia/Kolkata';
        continue when ts > now() - interval '2 hours';
        amt := round(c.rate * (30 + (n * 15) % 90) / 60.0);
        sub := case when n % 3 = 0 then 110 else 0 end;
        insert into public.gc_sessions (business_id, station_id, customer_id, customer_name, customer_phone, players, booked_minutes, start_at, end_at, status, bill_mode, bill_minutes, bill_amount)
        values (b, c.id, x, nm, ph, 2 + n % 3, 60, ts, ts + ((30 + (n * 15) % 90) || ' minutes')::interval, 'closed', 'played', 30 + (n * 15) % 90, amt) returning id into y;
        insert into public.gc_bills (business_id, number, session_id, customer_id, customer_name, customer_phone, station_name, station_type, lines, game_amount, items_amount,
                                     subtotal, total, paid, due, status, created_at)
        values (b, 'LU-' || n, y, x, nm, ph, c.name, c.type,
                jsonb_build_array(jsonb_build_object('kind', 'game', 'desc', c.name || ' · ' || (30 + (n * 15) % 90) || ' min', 'qty', 1, 'rate', amt, 'amount', amt))
                  || case when sub > 0 then jsonb_build_array(jsonb_build_object('kind', 'item', 'desc', 'Maggi', 'qty', 1, 'rate', 70, 'amount', 70),
                                                                jsonb_build_object('kind', 'item', 'desc', 'Coke 300 ml', 'qty', 1, 'rate', 40, 'amount', 40)) else '[]'::jsonb end,
                amt, sub, amt + sub, amt + sub, case when n % 29 = 0 then 0 else amt + sub end, case when n % 29 = 0 then amt + sub else 0 end,
                case when n % 29 = 0 then 'unpaid' else 'paid' end, ts + ((30 + (n * 15) % 90) || ' minutes')::interval) returning id into y;
        if n % 29 <> 0 then
          insert into public.gc_payments (business_id, bill_id, customer_id, mode, amount, created_at)
          values (b, y, x, (array['upi','cash','upi','card'])[1 + n % 4], amt + sub, ts + ((30 + (n * 15) % 90) || ' minutes')::interval);
        end if;
      end loop;
    end loop;
    -- live right now: two stations running, one upcoming booking
    for i in 1..2 loop
      select id into x from public.gc_stations where business_id = b order by sort offset (i - 1) * 3 limit 1;
      insert into public.gc_sessions (business_id, station_id, customer_name, customer_phone, players, booked_minutes, start_at, status, bill_mode)
      values (b, x, (array['Rohan Patil','Sid & friends'])[i], '91987654' || (3210 + i), 2 + i, 60, now() - ((20 + i * 15) || ' minutes')::interval, 'running', 'auto');
    end loop;
    insert into public.gc_bookings (business_id, station_type, customer_name, customer_phone, start_at, minutes, players, status, source) values
      (b, 'PS5', 'Aditya Joshi', '919876543299', date_trunc('hour', now()) + interval '3 hours', 120, 4, 'confirmed', 'staff'),
      (b, 'Snooker', 'Meera Kulkarni', '919876543288', date_trunc('hour', now()) + interval '1 day 2 hours', 60, 2, 'pending', 'online');
  end if;

  return format('%s is ready: %s (lifetime, everything unlocked) with demo data.', lower(trim(p_email)), v_name);
end $$;
revoke execute on function public.admin_demo_setup(text, text) from public, anon;
grant execute on function public.admin_demo_setup(text, text) to authenticated;
