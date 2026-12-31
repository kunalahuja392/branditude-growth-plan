-- =====================================================================================================
-- Coaching classes: message language and marks to students (Attar, 31 Dec 2026). Only for classes that Branditude
-- switches on (businesses.early_access 'msg_lang' and/or 'marks_student'); every other class sees nothing new.
--  * cl_settings.msg_lang: 'en' (default) | 'hi' | 'mr', the language of the ready-made WhatsApp messages.
--  * cl_settings.marks_student: when the class has 'marks_student', also offer the marks message to the student.
--  * cl_msg_prefs(): read by anyone who works in the class (cl_settings itself needs the fees right).
--  * cl_msg_prefs_save(): owner only, like cl_settings_save.
-- Messages open in the class's own WhatsApp (click to chat): no Meta template, no credits.
-- To undo: drop both functions and the two columns.
-- =====================================================================================================
alter table public.cl_settings add column if not exists msg_lang text not null default 'en';
alter table public.cl_settings add column if not exists marks_student boolean not null default true;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cl_settings_msg_lang_chk') then
    alter table public.cl_settings add constraint cl_settings_msg_lang_chk check (msg_lang in ('en', 'hi', 'mr'));
  end if;
end $$;

create or replace function public.cl_msg_prefs(p_business uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.cl_read(p_business) then raise exception 'Not allowed'; end if;
  return coalesce((select jsonb_build_object('lang', msg_lang, 'marks_student', marks_student) from public.cl_settings where business_id = p_business),
                  jsonb_build_object('lang', 'en', 'marks_student', true));
end $$;

create or replace function public.cl_msg_prefs_save(p_business uuid, p_lang text, p_marks_student boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_staff() or (public.cl_can(p_business) and public.has_perm(p_business, 'settings'))) then raise exception 'Only the owner can change this'; end if;
  if p_lang is not null and p_lang not in ('en', 'hi', 'mr') then raise exception 'Choose English, Hindi or Marathi'; end if;
  insert into public.cl_settings (business_id) values (p_business) on conflict do nothing;
  update public.cl_settings set msg_lang = coalesce(p_lang, msg_lang), marks_student = coalesce(p_marks_student, marks_student), updated_at = now()
   where business_id = p_business;
  return public.cl_msg_prefs(p_business);
end $$;
revoke execute on function public.cl_msg_prefs(uuid) from public, anon;
revoke execute on function public.cl_msg_prefs_save(uuid, text, boolean) from public, anon;
grant execute on function public.cl_msg_prefs(uuid) to authenticated;
grant execute on function public.cl_msg_prefs_save(uuid, text, boolean) to authenticated;
