-- Interns portal: admins (in_mgr) can read every intern's mailbox and attachments (read-only: they can't
-- send as, mark read or delete in someone else's mailbox). Interns are told on their Mail screen.
drop policy if exists in_mail_read on public.in_mail;
create policy in_mail_read on public.in_mail for select using (
  public.in_mgr() or person_id in (select id from public.in_people where user_id = auth.uid()));

do $$ begin
  if to_regclass('storage.buckets') is null then return; end if;
  drop policy if exists in_mail_files_read on storage.objects;
  create policy in_mail_files_read on storage.objects for select to authenticated
    using (bucket_id = 'in-mail' and (public.in_mgr() or (storage.foldername(name))[1] in (select id::text from public.in_people where user_id = auth.uid())));
end $$;
