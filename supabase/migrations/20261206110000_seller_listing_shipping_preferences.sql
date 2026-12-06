-- Sellers can store their own shipping defaults; this is not public listing data.
create table if not exists public.seller_listing_shipping_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  dispatch text not null default 'standard' check (dispatch in ('standard','fast','extended')),
  delivery text not null default 'tracking' check (delivery in ('tracking','tracked-1-3','tracked-3-5'))
);
alter table public.seller_listing_shipping_preferences enable row level security;
revoke all on public.seller_listing_shipping_preferences from public,anon,authenticated;
grant select,insert,update on public.seller_listing_shipping_preferences to authenticated;
grant all on public.seller_listing_shipping_preferences to service_role;
create policy "Read own shipping presets" on public.seller_listing_shipping_preferences for select to authenticated using ((select auth.uid())=user_id);
create policy "Save own shipping presets" on public.seller_listing_shipping_preferences for insert to authenticated with check ((select auth.uid())=user_id);
create policy "Edit own shipping presets" on public.seller_listing_shipping_preferences for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
