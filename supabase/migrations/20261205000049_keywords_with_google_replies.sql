-- Keywords can also be managed from the Google auto-reply screen, so the Google auto-reply feature can edit them too (not only Keywords & SEO).
drop policy if exists bk_rw on public.business_keywords;
create policy bk_rw on public.business_keywords for all using (public.is_member(business_id) or public.is_staff())
  with check (public.can_use(business_id, 'seo') or public.can_use(business_id, 'google_replies'));
