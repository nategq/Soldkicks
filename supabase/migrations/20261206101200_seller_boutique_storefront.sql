-- Optional public shop presentation metadata; no listing, fee or payment data changes.
alter table public.marketplace_profiles
  add column if not exists store_avatar_path text check (store_avatar_path ~ ('^'||id::text||'/storefront/[0-9a-f-]{36}\.(jpg|png|webp)
  add column if not exists store_wallpaper_path text check (store_wallpaper_path ~ ('^'||id::text||'/storefront/[0-9a-f-]{36}\.(jpg|png|webp)
  add column if not exists store_background_color text check (store_background_color ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists store_custom_accent text check (store_custom_accent ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists store_boutique_layout text check (store_boutique_layout in ('featured','standard','live')),
  add column if not exists store_social_links jsonb check (
    jsonb_typeof(store_social_links) = 'object' and
    char_length(store_social_links::text) <= 1300 and
    store_social_links - array['Instagram','TikTok','YouTube','X','Facebook'] = '{}'::jsonb
  );

grant select (store_avatar_path,store_wallpaper_path,store_background_color,store_custom_accent,store_boutique_layout,store_social_links)
  on public.marketplace_profiles to anon,authenticated;
-- Only the owner-checked server action uses the service-role update grant; do not grant client UPDATE.
)),
  add column if not exists store_wallpaper_path text,
  add column if not exists store_background_color text check (store_background_color ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists store_custom_accent text check (store_custom_accent ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists store_boutique_layout text check (store_boutique_layout in ('featured','standard','live')),
  add column if not exists store_social_links jsonb check (
    jsonb_typeof(store_social_links) = 'object' and
    char_length(store_social_links::text) <= 1300 and
    store_social_links - array['Instagram','TikTok','YouTube','X','Facebook'] = '{}'::jsonb
  );

alter table public.marketplace_profiles
  add constraint marketplace_profile_own_store_avatar check (
    store_avatar_path ~ ('^'||id::text||'/storefront/[0-9a-f-]{36}\.(jpg|png|webp)$')
  ),
  add constraint marketplace_profile_own_store_wallpaper check (
    store_wallpaper_path ~ ('^'||id::text||'/storefront/[0-9a-f-]{36}\.(jpg|png|webp)$')
  );

grant select (store_avatar_path,store_wallpaper_path,store_background_color,store_custom_accent,store_boutique_layout,store_social_links)
  on public.marketplace_profiles to anon,authenticated;
-- Only the owner-checked server action uses the service-role update grant; do not grant client UPDATE.
)),
  add column if not exists store_background_color text check (store_background_color ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists store_custom_accent text check (store_custom_accent ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists store_boutique_layout text check (store_boutique_layout in ('featured','standard','live')),
  add column if not exists store_social_links jsonb check (
    jsonb_typeof(store_social_links) = 'object' and
    char_length(store_social_links::text) <= 1300 and
    store_social_links - array['Instagram','TikTok','YouTube','X','Facebook'] = '{}'::jsonb
  );

alter table public.marketplace_profiles
  add constraint marketplace_profile_own_store_avatar check (
    store_avatar_path ~ ('^'||id::text||'/storefront/[0-9a-f-]{36}\.(jpg|png|webp)$')
  ),
  add constraint marketplace_profile_own_store_wallpaper check (
    store_wallpaper_path ~ ('^'||id::text||'/storefront/[0-9a-f-]{36}\.(jpg|png|webp)$')
  );

grant select (store_avatar_path,store_wallpaper_path,store_background_color,store_custom_accent,store_boutique_layout,store_social_links)
  on public.marketplace_profiles to anon,authenticated;
-- Only the owner-checked server action uses the service-role update grant; do not grant client UPDATE.
)),
  add column if not exists store_wallpaper_path text,
  add column if not exists store_background_color text check (store_background_color ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists store_custom_accent text check (store_custom_accent ~ '^#[0-9a-fA-F]{6}$'),
  add column if not exists store_boutique_layout text check (store_boutique_layout in ('featured','standard','live')),
  add column if not exists store_social_links jsonb check (
    jsonb_typeof(store_social_links) = 'object' and
    char_length(store_social_links::text) <= 1300 and
    store_social_links - array['Instagram','TikTok','YouTube','X','Facebook'] = '{}'::jsonb
  );

alter table public.marketplace_profiles
  add constraint marketplace_profile_own_store_avatar check (
    store_avatar_path ~ ('^'||id::text||'/storefront/[0-9a-f-]{36}\.(jpg|png|webp)$')
  ),
  add constraint marketplace_profile_own_store_wallpaper check (
    store_wallpaper_path ~ ('^'||id::text||'/storefront/[0-9a-f-]{36}\.(jpg|png|webp)$')
  );

grant select (store_avatar_path,store_wallpaper_path,store_background_color,store_custom_accent,store_boutique_layout,store_social_links)
  on public.marketplace_profiles to anon,authenticated;
-- Only the owner-checked server action uses the service-role update grant; do not grant client UPDATE.
