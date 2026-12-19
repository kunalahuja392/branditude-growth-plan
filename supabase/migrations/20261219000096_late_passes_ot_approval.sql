-- Late passes + make-up time + OT and off-day work only when the admin approves.
--  * late_rule 'passes': late up to late_t1_min (15) allowed late_t1_days (4) days a month; up to late_t2_min (30) another late_t2_days (4) days.
--    Every other late minute is owed: made up by staying past shift end on that day or any later day (late_makeup), or cut from salary per minute.
--  * Overtime (minutes past shift end beyond overtime_after_min, after make-up) is paid only on days the admin approved (ot_needs_approval).
--  * Working on a weekly off / holiday earns the extra day's pay only if the admin approved that day (offday_needs_approval), ideally in advance.
alter table public.att_settings drop constraint if exists att_settings_late_rule_check;
alter table public.att_settings add constraint att_settings_late_rule_check check (late_rule in ('none','half_day_per','full_day_per','fixed_per_late','per_minute','passes'));
alter table public.att_settings
  add column if not exists late_t1_min int not null default 15 check (late_t1_min between 1 and 240),
  add column if not exists late_t1_days int not null default 4 check (late_t1_days between 0 and 31),
  add column if not exists late_t2_min int not null default 30 check (late_t2_min between 1 and 480),
  add column if not exists late_t2_days int not null default 4 check (late_t2_days between 0 and 31),
  add column if not exists late_makeup boolean not null default true,
  add column if not exists ot_needs_approval boolean not null default false,
  add column if not exists offday_needs_approval boolean not null default false;
alter table public.attendance
  add column if not exists ot_approved boolean not null default false,
  add column if not exists offday_approved boolean not null default false,
  add column if not exists approved_by uuid;

-- who approved: set from the signed-in user whenever an approval is switched on
create or replace function public.att_stamp_approval() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.ot_approved and not coalesce(old.ot_approved, false)) or (new.offday_approved and not coalesce(old.offday_approved, false)) then new.approved_by := auth.uid(); end if;
  return new;
end $$;
revoke execute on function public.att_stamp_approval() from public, anon, authenticated;
drop trigger if exists att_stamp_approval on public.attendance;
create trigger att_stamp_approval before insert or update of ot_approved, offday_approved on public.attendance for each row execute function public.att_stamp_approval();
