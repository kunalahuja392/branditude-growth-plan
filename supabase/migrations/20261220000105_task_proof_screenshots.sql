-- Tasks that need screenshot proof: the admin sets how many photos an intern must attach (proof_needed);
-- the intern uploads them when submitting (bucket "interns", own folder) and can't submit with fewer.
alter table public.in_tasks add column if not exists proof_needed int not null default 0 check (proof_needed between 0 and 10);
alter table public.in_tasks add column if not exists proof jsonb not null default '[]';

create or replace function public.in_task_create(p_people uuid[], p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare x uuid; n int := 0; me uuid := public.in_my_id(); mgr boolean := public.in_mgr(); f jsonb := coalesce(p->'files', '[]');
  grp uuid := nullif(p->>'group_id', '')::uuid; par public.in_tasks; b uuid := gen_random_uuid(); ppl uuid[] := coalesce(p_people, '{}');
  sd date := nullif(p->>'start_date', '')::date; dd date := nullif(p->>'due_date', '')::date; t public.in_tasks; pr public.in_people;
  hid boolean := coalesce((p->>'hidden')::boolean, false); pn int := least(greatest(coalesce(nullif(p->>'proof_needed', '')::int, 0), 0), 10);
begin
  if me is null and not mgr then raise exception 'You are not on the intern list'; end if;
  if coalesce(trim(p->>'title'), '') = '' then raise exception 'Say or type what the task is'; end if;
  if jsonb_typeof(f) <> 'array' or jsonb_array_length(f) > 10 then raise exception 'Up to 10 photos or voice notes'; end if;
  if exists (select 1 from jsonb_array_elements(f) e where e->>'kind' not in ('photo', 'voice') or (e->>'path') not like auth.uid()::text || '/%') then raise exception 'Bad attachment'; end if;
  if sd is not null and dd is not null and dd < sd then raise exception 'The deadline is before the start date'; end if;
  if hid and not mgr then raise exception 'Only the admin can post hidden tasks'; end if;
  if hid and (sd is null or sd <= public.in_today()) then hid := false; end if;   -- hidden only makes sense for a later start date
  if grp is not null then
    if not mgr then raise exception 'Only the admin can give tasks to a group'; end if;
    ppl := ppl || array(select id from public.in_people where group_id = grp and status = 'active' and not id = any (ppl));
  end if;
  if nullif(p->>'parent_id', '') is not null then
    select * into par from public.in_tasks where id = (p->>'parent_id')::uuid;
    if par.id is null then raise exception 'Main task not found'; end if;
    if not mgr then raise exception 'Only the admin can add subtasks'; end if;
    if coalesce(array_length(ppl, 1), 0) <> 1 then raise exception 'A subtask goes to one intern'; end if;
    grp := coalesce(grp, par.group_id); b := par.batch;
  end if;
  foreach x in array ppl loop
    select * into pr from public.in_people where id = x and status = 'active';
    if pr.id is null then raise exception 'Person not found'; end if;
    insert into public.in_tasks (person_id, title, details, due_date, start_date, priority, points, files, from_person, parent_id, group_id, batch, transcript, ref_link, cred_email, cred_password, hidden, notify_pending, proof_needed)
    values (x, left(trim(p->>'title'), 160), coalesce(p->>'details', ''), dd, sd, coalesce(nullif(p->>'priority', ''), 'normal'),
            case when mgr then coalesce(nullif(p->>'points', '')::int, 10) else 0 end, f, me, par.id, grp, b,
            left(coalesce(p->>'transcript', ''), 6000), left(coalesce(p->>'ref_link', ''), 1000),
            case when mgr then left(coalesce(p->>'cred_email', ''), 200) else '' end, case when mgr then left(coalesce(p->>'cred_password', ''), 200) else '' end, hid, hid, pn)
    returning * into t;
    if not hid then perform public.in_wa('in_task_assigned', pr.phone, array[public.in_first(pr.name), t.title,
      coalesce(to_char(t.start_date, 'DD Mon YYYY'), 'Today'), coalesce(to_char(t.due_date, 'DD Mon YYYY'), 'No deadline')]); end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Choose who the task is for'; end if;
  return n;
end $$;

drop function if exists public.in_task_move(uuid, text, text, text);
create or replace function public.in_task_move(p_task uuid, p_status text, p_link text default null, p_note text default null, p_proof jsonb default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v uuid := public.in_my_id(); t public.in_tasks; pf jsonb;
begin
  select * into t from public.in_tasks where id = p_task for update;
  if t.id is null or (t.person_id is distinct from v and not public.in_mgr()) then raise exception 'Not allowed'; end if;
  if t.status = 'done' then raise exception 'This task is already approved'; end if;
  if p_status not in ('todo', 'doing', 'review') then raise exception 'Not allowed'; end if;
  pf := coalesce(p_proof, t.proof);
  if jsonb_typeof(pf) <> 'array' or jsonb_array_length(pf) > 10 then raise exception 'Up to 10 screenshots'; end if;
  if p_proof is not null and exists (select 1 from jsonb_array_elements(p_proof) e where (e->>'path') not like auth.uid()::text || '/%') then raise exception 'Bad attachment'; end if;
  if p_status = 'review' and t.proof_needed > 0 and jsonb_array_length(pf) < t.proof_needed then
    raise exception 'Attach % screenshot(s) to submit this task', t.proof_needed; end if;
  if p_status = 'review' and t.proof_needed = 0 and coalesce(nullif(trim(p_link), ''), nullif(trim(p_note), ''), nullif(t.link, '')) is null then raise exception 'Add a link or a note about your work'; end if;
  update public.in_tasks set status = p_status, link = coalesce(nullif(trim(p_link), ''), link), note = coalesce(p_note, note), proof = pf,
         submitted_at = case when p_status = 'review' then now() else submitted_at end
   where id = p_task returning * into t;
  return to_jsonb(t);
end $$;
revoke execute on function public.in_task_move(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.in_task_move(uuid, text, text, text, jsonb) to authenticated;
