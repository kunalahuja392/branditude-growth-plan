-- Turn a running normal game into an LP match (customer says so after it started). Time so far becomes the first game to split.
create or replace function public.gc_make_lp(p_session uuid, p_players text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.gc_sessions; lp text[];
begin
  select * into s from public.gc_sessions where id = p_session for update; if not found then raise exception 'Session not found'; end if;
  perform public.gc_guard(s.business_id);
  if s.status not in ('running','paused') then raise exception 'This game has already stopped'; end if;
  if s.is_lp then raise exception 'This is already an LP match'; end if;
  lp := array(select trim(x) from unnest(coalesce(p_players, '{}')) x where trim(x) <> '');
  if cardinality(lp) < 2 then raise exception 'An LP match needs at least 2 player names'; end if;
  if (select count(distinct lower(x)) from unnest(lp) x) <> cardinality(lp) then raise exception 'Player names must be different'; end if;
  update public.gc_sessions set is_lp = true, lp_players = lp, players = greatest(players, cardinality(lp)),
         customer_name = case when coalesce(trim(customer_name), '') = '' then array_to_string(lp, ' vs ') else customer_name end,
         notes = trim(notes || ' [Made LP at ' || to_char(now() at time zone 'Asia/Kolkata', 'HH12:MI am') || ']')
  where id = s.id;
  return public.gc_view(s.id);
end $$;
revoke execute on function public.gc_make_lp(uuid, text[]) from public, anon;
grant execute on function public.gc_make_lp(uuid, text[]) to authenticated;
