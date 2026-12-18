-- Fix: inside the EXISTS on businesses, bare "name" meant businesses.name, so logo uploads were always refused.
drop policy if exists logos_ins on storage.objects;
drop policy if exists logos_upd on storage.objects;
drop policy if exists logos_del on storage.objects;
create policy logos_ins on storage.objects for insert to authenticated with check (bucket_id = 'logos' and exists
  (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and (public.is_staff() or public.biz_admin(b.id))));
create policy logos_upd on storage.objects for update to authenticated using (bucket_id = 'logos' and exists
  (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and (public.is_staff() or public.biz_admin(b.id))));
create policy logos_del on storage.objects for delete to authenticated using (bucket_id = 'logos' and exists
  (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and (public.is_staff() or public.biz_admin(b.id))));

-- Same bug in the menu photo and expense-bill policies: fix them here too.
drop policy if exists menu_img_insert on storage.objects;
drop policy if exists menu_img_update on storage.objects;
drop policy if exists menu_img_delete on storage.objects;
create policy menu_img_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'menu' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and public.can_use(b.id, 'menu')));
create policy menu_img_update on storage.objects for update to authenticated
  using (bucket_id = 'menu' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and public.can_use(b.id, 'menu')));
create policy menu_img_delete on storage.objects for delete to authenticated
  using (bucket_id = 'menu' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and public.can_use(b.id, 'menu')));
drop policy if exists bills_read on storage.objects;
create policy bills_read on storage.objects for select to authenticated
  using (bucket_id = 'bills' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and public.has_perm(b.id, 'accounts')));
drop policy if exists bills_insert on storage.objects;
create policy bills_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'bills' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and public.can_use(b.id, 'accounting')));
drop policy if exists bills_delete on storage.objects;
create policy bills_delete on storage.objects for delete to authenticated
  using (bucket_id = 'bills' and exists (select 1 from public.businesses b where b.id::text = (storage.foldername(objects.name))[1] and public.can_use(b.id, 'accounting')));
