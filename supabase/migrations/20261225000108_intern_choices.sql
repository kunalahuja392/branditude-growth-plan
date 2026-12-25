-- Interns pick extra roles they are comfortable with (one or more), a day off, and a few details about themselves.
-- A picked day off becomes a normal leave request, so the admin still approves it in Interns > Leave & late requests.
create table if not exists public.in_choices (
  person_id uuid primary key references public.in_people(id) on delete cascade,
  roles text[] not null default '{}',
  day_off date,
  request_id uuid references public.in_requests(id) on delete set null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.in_choices enable row level security;
drop policy if exists in_choices_read on public.in_choices;
create policy in_choices_read on public.in_choices for select using (public.in_mgr() or person_id = public.in_my_id());
revoke all on public.in_choices from anon, authenticated;
grant select on public.in_choices to authenticated;

create or replace function public.in_choices_save(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := public.in_my_id(); r text[]; d date := nullif(p->>'day_off', '')::date; old public.in_choices; req uuid; det jsonb;
begin
  if me is null then raise exception 'You are not on the intern list'; end if;
  select coalesce(array_agg(distinct x), '{}') into r from jsonb_array_elements_text(coalesce(p->'roles', '[]')) x;
  if cardinality(r) = 0 then raise exception 'Choose at least one role'; end if;
  if not r <@ array['sales', 'ugc', 'shoot', 'edit', 'legal', 'setup', 'social'] then raise exception 'Choose roles from the list'; end if;
  det := coalesce(p->'details', '{}');
  if jsonb_typeof(det) <> 'object' or length(det::text) > 4000 then raise exception 'Please keep your answers shorter'; end if;
  perform 1 from public.in_people where id = me for update;
  select * into old from public.in_choices where person_id = me;
  req := old.request_id;
  if d is distinct from old.day_off then
    if d is not null and (d < public.in_today() or d > public.in_today() + 45) then raise exception 'That day is no longer available'; end if;
    if exists (select 1 from public.in_requests where id = req and status = 'approved') then
      raise exception 'Your day off is already approved. Ask your mentor to change it'; end if;
    update public.in_requests set status = 'cancelled' where id = req and status = 'pending';
    req := null;
    if d is not null and not exists (select 1 from public.in_requests where person_id = me and kind = 'leave' and status in ('pending', 'approved') and d between day_from and day_to) then
      insert into public.in_requests (person_id, kind, day_from, day_to, reason) values (me, 'leave', d, d, 'Day off picked on the portal') returning id into req;
    end if;
  end if;
  insert into public.in_choices (person_id, roles, day_off, request_id, details) values (me, r, d, req, det)
  on conflict (person_id) do update set roles = excluded.roles, day_off = excluded.day_off, request_id = excluded.request_id, details = excluded.details, updated_at = now();
end $$;
revoke all on function public.in_choices_save(jsonb) from public, anon;
grant execute on function public.in_choices_save(jsonb) to authenticated;
