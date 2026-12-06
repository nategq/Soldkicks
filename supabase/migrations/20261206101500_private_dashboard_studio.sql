-- User-owned preference records. No public profile, storefront or global theme is modified.
create table if not exists public.dashboard_studio_preferences (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('buyer','seller')),
  theme text not null default 'midnight' check (theme in ('midnight','carbon','hardwood','concrete','obsidian')),
  module_order text[] not null default '{}',
  pinned text[] not null default '{}',
  hidden text[] not null default '{}',
  background_webp text check (background_webp is null or (
    octet_length(background_webp) between 24 and 262144
    and background_webp ~ '^UklGR[A-Za-z0-9+/]+={0,2}$'
  )),
  primary key (user_id, kind),
  constraint dashboard_studio_allowed_modules check (
    cardinality(module_order)<=8 and cardinality(pinned)<=8 and cardinality(hidden)<=8
    and case kind when 'buyer' then
      (module_order || pinned || hidden) <@ array['scan','purchases','saved','live','alerts']::text[]
    else
      (module_order || pinned || hidden) <@ array['quick-list','storefront','listings','ship','earnings','shipping-presets','live','alerts']::text[]
    end
  )
);
alter table public.dashboard_studio_preferences enable row level security;
revoke all on public.dashboard_studio_preferences from anon, public, authenticated;
grant select, insert, update on public.dashboard_studio_preferences to authenticated;

create policy dashboard_studio_read_own on public.dashboard_studio_preferences
  for select to authenticated using (user_id=(select auth.uid()));
create policy dashboard_studio_insert_own on public.dashboard_studio_preferences
  for insert to authenticated with check (user_id=(select auth.uid()));
create policy dashboard_studio_update_own on public.dashboard_studio_preferences
  for update to authenticated using (user_id=(select auth.uid()))
  with check (user_id=(select auth.uid()));
