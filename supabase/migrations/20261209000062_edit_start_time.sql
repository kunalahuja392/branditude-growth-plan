-- Owner/admin can change when a game started (running, paused or stopped but not billed yet).
create or replace function public.gc_set_start(p_session uuid, p_start timestamptz) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.gc_sessions; first_end timestamptz; prev_end timestamptz; seg_end timestamptz;
begin
  select * into s from public.gc_sessions where id = p_session for update; if not found then raise exception 'Game not found'; end if;
  perform public.gc_guard(s.business_id);
  if not (public.is_staff() or public.has_perm(s.business_id, 'settings')) then raise exception 'Only the owner can change the start time'; end if;
  if s.status not in ('running', 'paused', 'billing') then raise exception 'This game is already billed or cancelled'; end if;
  p_start := date_trunc('minute', p_start);
  if p_start is null then raise exception 'Pick a start time'; end if;
  if p_start > now() then raise exception 'Start time can''t be in the future'; end if;
  if p_start < now() - interval '24 hours' then raise exception 'Start time can only go back up to 24 hours'; end if;
  select coalesce(end_at, now()) into first_end from public.gc_intervals where session_id = s.id order by start_at limit 1;
  if p_start >= coalesce(first_end, now()) then raise exception 'Start time must be before the game was first paused or stopped (%)', to_char(first_end at time zone 'Asia/Kolkata', 'HH12:MI am'); end if;
  select min(to_at) into seg_end from public.gc_lp_segments where session_id = s.id;
  if seg_end is not null and p_start >= seg_end then raise exception 'Start time must be before the first LP frame ended'; end if;
  select max(coalesce(g.end_at, now())) into prev_end from public.gc_sessions g
   where g.station_id = s.station_id and g.id <> s.id and g.status not in ('cancelled') and g.start_at < s.start_at;
  if prev_end is not null and p_start < prev_end then
    raise exception 'The previous game on this station ended at % — start can''t be before that', to_char(prev_end at time zone 'Asia/Kolkata', 'HH12:MI am');
  end if;
  update public.gc_lp_segments set from_at = p_start where session_id = s.id and from_at = s.start_at;
  update public.gc_intervals set start_at = p_start
   where id = (select id from public.gc_intervals where session_id = s.id order by start_at limit 1);
  update public.gc_sessions set start_at = p_start,
         notes = trim(coalesce(notes, '') || ' [Start changed ' || to_char(s.start_at at time zone 'Asia/Kolkata', 'HH12:MI am') || ' → ' || to_char(p_start at time zone 'Asia/Kolkata', 'HH12:MI am') || ']')
   where id = s.id;
  return jsonb_build_object('ok', true, 'start_at', p_start);
end $$;
revoke execute on function public.gc_set_start(uuid, timestamptz) from public, anon;
grant execute on function public.gc_set_start(uuid, timestamptz) to authenticated;
