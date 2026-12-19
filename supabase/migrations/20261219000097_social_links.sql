-- Social links on the review QR page: "Follow us" buttons (Instagram, Facebook, YouTube, X, LinkedIn, website, Zomato, Swiggy)
-- and a WhatsApp chat button with a ready-made message. Owners edit them in Business profile.
alter table public.businesses add column if not exists socials jsonb not null default '{}';
alter table public.businesses drop constraint if exists businesses_socials_obj;
alter table public.businesses add constraint businesses_socials_obj check (jsonb_typeof(socials) = 'object' and length(socials::text) < 4000);
grant update (socials) on public.businesses to authenticated;

create or replace function public.public_business(p_slug text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', b.id, 'name', b.name, 'google_review_link', b.google_review_link, 'city', b.city,
    'country_code', coalesce(nullif(b.country_code,''),'91'), 'logo_url', b.logo_url, 'locality', b.locality, 'category', cat.name, 'icon', cat.icon,
    'socials', coalesce(b.socials, '{}'))
  from public.businesses b left join public.categories cat on cat.id = b.category_id
  where b.slug = p_slug and b.status in ('active','trial','pending_payment')
$$;
