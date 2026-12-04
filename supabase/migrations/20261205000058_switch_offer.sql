-- Switch a running game to an offer price (e.g. winter offer) or back to normal. The offer price counts from the start of the game,
-- so the game must have started inside the offer's days and hours.
create or replace function public.gc_set_game(p_session uuid, p_game text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.gc_sessions; st public.gc_stations; g jsonb; gm text := nullif(trim(coalesce(p_game, '')), ''); t time; d int;
begin
  select * into s from public.gc_sessions where id = p_session for update; if not found then raise exception 'Session not found'; end if;
  perform public.gc_guard(s.business_id);
  if s.status not in ('running','paused','billing') then raise exception 'This game is already closed'; end if;
  select * into st from public.gc_stations where id = s.station_id;
  if gm is not null then
    select x into g from jsonb_array_elements(coalesce(st.games, '[]')) x where x->>'name' = gm;
    if g is null then raise exception '% is not set up on %', gm, st.name; end if;
    t := (s.start_at at time zone 'Asia/Kolkata')::time; d := extract(isodow from s.start_at at time zone 'Asia/Kolkata')::int;
    if g ? 'days' and not (g->'days' @> to_jsonb(d)) then raise exception '% isn''t available on the day this game started', gm; end if;
    if (g ? 'from' and t < (g->>'from')::time) or (g ? 'until' and t >= (g->>'until')::time) then
      raise exception '% is only for games started between % and %', gm, to_char(coalesce(g->>'from', '00:00')::time, 'FMHH12:MI am'), to_char(coalesce(g->>'until', '23:59')::time, 'FMHH12:MI am');
    end if;
  end if;
  update public.gc_sessions set game = gm, bill_amount = null,
         notes = trim(notes || ' [' || coalesce(gm, 'Normal price') || ' from ' || to_char(now() at time zone 'Asia/Kolkata', 'HH12:MI am') || ']')
  where id = s.id;
  return public.gc_view(s.id);
end $$;
revoke execute on function public.gc_set_game(uuid, text) from public, anon;
grant execute on function public.gc_set_game(uuid, text) to authenticated;
