-- =====================================================================================================
-- Gaming club: one station can't hold two bookings at the same time (reported by Kinjal, 28 Dec 2026).
--
--  * gc_booking_save refuses a booking that overlaps another pending/confirmed booking on the same station
--    and says which time is taken. Bookings that only touch (6-7 and 7-8) don't clash.
--  * A game running on the station past the new start stops the save with hint 'gc_game_on'; the form then
--    offers "Book anyway" (allow_running: true).
--  * Approving an online request ("Any PS5") gives it the first free station of that type, or is refused.
--  * Saves for one club wait for each other (advisory lock), so two saves at once can't both take a slot.
--  * Only saves that take a slot are checked: cancel, no-show, arrived, name/notes changes and bookings whose
--    time is over always save.
--  To undo: put back gc_booking_save from 20261117000029_gaming_clubs.sql and drop gc_booking_clash.
-- =====================================================================================================

-- Why a slot is taken, or null when it's free.
create or replace function public.gc_booking_clash(p_station uuid, p_from timestamptz, p_to timestamptz, p_skip uuid, p_games boolean default true)
returns text language plpgsql security definer set search_path = public as $$
declare k record; nm text;
begin
  select name into nm from public.gc_stations where id = p_station;
  select b.customer_name, b.start_at, b.start_at + b.minutes * interval '1 minute' as till into k
    from public.gc_bookings b
   where b.station_id = p_station and b.id is distinct from p_skip and b.status in ('pending', 'confirmed')
     and b.start_at < p_to and b.start_at + b.minutes * interval '1 minute' > p_from
   order by b.start_at limit 1;
  if found then
    return format('%s is already booked %s to %s for %s. Pick another time or station, or cancel that booking first.', nm,
      to_char(k.start_at at time zone 'Asia/Kolkata', 'FMDD Mon, FMHH12:MI am'), to_char(k.till at time zone 'Asia/Kolkata', 'FMHH12:MI am'), k.customer_name);
  end if;
  if p_games then
    -- a game on the station now, up to its booked end (paused time pushes the end back, as on the Bookings page)
    select now() + greatest(interval '0', g.booked_minutes * interval '1 minute' - coalesce((select sum(coalesce(i.end_at, now()) - i.start_at)
             from public.gc_intervals i where i.session_id = g.id), interval '0')) as till into k
      from public.gc_sessions g
     where g.station_id = p_station and g.status in ('running', 'paused') and g.booked_minutes > 0 and g.booking_id is distinct from p_skip
     limit 1;
    if found and p_from < k.till and p_to > now() then
      return format('%s has a game on until %s.', nm, to_char(k.till at time zone 'Asia/Kolkata', 'FMHH12:MI am'));
    end if;
  end if;
  return null;
end $$;
revoke all on function public.gc_booking_clash(uuid, timestamptz, timestamptz, uuid, boolean) from public, anon, authenticated;

create or replace function public.gc_booking_save(p_business uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k public.gc_bookings; o public.gc_bookings; ph text; till timestamptz; why text; pick uuid; chk_games boolean := not coalesce((p->>'allow_running')::boolean, false);
begin
  perform public.gc_guard(p_business);
  -- one booking save at a time per club, so two saves at the same moment can't both see a free slot
  perform pg_advisory_xact_lock(hashtextextended('gc_booking:' || p_business::text, 0));
  if nullif(p->>'station_id', '') is not null
     and not exists (select 1 from public.gc_stations where id = (p->>'station_id')::uuid and business_id = p_business) then raise exception 'Station not found'; end if;
  ph := nullif(public.norm_phone(p->>'customer_phone', (select country_code from public.businesses where id = p_business)), '');
  if nullif(p->>'id', '') is null then
    if coalesce(trim(p->>'customer_name'), '') = '' then raise exception 'Enter the customer''s name'; end if;
    insert into public.gc_bookings (business_id, station_id, station_type, customer_name, customer_phone, start_at, minutes, players, status, notes)
    values (p_business, nullif(p->>'station_id', '')::uuid, nullif(p->>'station_type', ''), trim(p->>'customer_name'), ph, (p->>'start_at')::timestamptz,
            coalesce((p->>'minutes')::int, 60), coalesce((p->>'players')::int, 1), coalesce(nullif(p->>'status', ''), 'confirmed'), coalesce(p->>'notes', ''))
    returning * into k;
  else
    select * into o from public.gc_bookings where id = (p->>'id')::uuid and business_id = p_business for update;
    if o.id is null then raise exception 'Booking not found'; end if;
    update public.gc_bookings set
      station_id = case when p ? 'station_id' then nullif(p->>'station_id', '')::uuid else station_id end,
      customer_name = coalesce(nullif(trim(p->>'customer_name'), ''), customer_name), customer_phone = case when p ? 'customer_phone' then ph else customer_phone end,
      start_at = coalesce((p->>'start_at')::timestamptz, start_at), minutes = coalesce((p->>'minutes')::int, minutes),
      players = coalesce((p->>'players')::int, players), status = coalesce(nullif(p->>'status', ''), status), notes = coalesce(p->>'notes', notes)
    where id = o.id returning * into k;
  end if;

  -- Check the slot only when this save takes one: a new booking, a new time/length/station, or an approval.
  -- Cancel, no-show, arrived and note changes are never stopped, nor is a booking whose time is already over.
  till := k.start_at + k.minutes * interval '1 minute';
  if k.status in ('pending', 'confirmed') and till > now()
     and (o.id is null or (o.station_id, o.start_at, o.minutes) is distinct from (k.station_id, k.start_at, k.minutes) or o.status is distinct from k.status) then
    if k.station_id is not null then
      why := public.gc_booking_clash(k.station_id, k.start_at, till, k.id, false);
      if why is not null then raise exception '%', why; end if;
      if chk_games then
        why := public.gc_booking_clash(k.station_id, k.start_at, till, k.id, true);
        if why is not null then raise exception '%', why using hint = 'gc_game_on'; end if; -- the form offers "Book anyway" (allow_running)
      end if;
    elsif k.status = 'confirmed' and k.station_type is not null then
      -- "Any PS5" (online requests): approving gives it the first free station of that type
      select s.id into pick from public.gc_stations s
       where s.business_id = p_business and s.active and s.type = k.station_type and public.gc_booking_clash(s.id, k.start_at, till, k.id, chk_games) is null
       order by s.sort, s.name limit 1;
      if pick is null then raise exception 'No % station is free from % to %.', k.station_type,
        to_char(k.start_at at time zone 'Asia/Kolkata', 'FMDD Mon, FMHH12:MI am'), to_char(till at time zone 'Asia/Kolkata', 'FMHH12:MI am'); end if;
      update public.gc_bookings set station_id = pick where id = k.id returning * into k;
    end if;
  end if;
  return to_jsonb(k);
end $$;

create index if not exists gc_bookings_station_time on public.gc_bookings (station_id, start_at) where status in ('pending', 'confirmed');
