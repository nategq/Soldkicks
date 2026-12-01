create table public.hidden_library_photos (
  seller_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  path text not null check (split_part(path, '/', 1) = seller_id::text),
  primary key (seller_id, path)
);

alter table public.hidden_library_photos enable row level security;
revoke all on public.hidden_library_photos from public, anon, authenticated;
grant select, insert on public.hidden_library_photos to service_role;

-- Hide from the library while preserving queued listings and historical image URLs.
create function public.hide_library_photo(seller uuid, photo_path text, photo_url text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.sneaker_listings listing
    where listing.seller_id = seller
      and listing.photo_urls @> array[photo_url]
      and (
        listing.status = 'active'
        or exists (
          select 1 from public.orders purchase
          where purchase.listing_id = listing.id and purchase.status = 'paid'
        )
      )
  ) then
    return false;
  end if;

  insert into public.hidden_library_photos (seller_id, path)
  values (seller, photo_path)
  on conflict (seller_id, path) do nothing;
  return true;
end;
$$;

revoke all on function public.hide_library_photo(uuid, text, text) from public, anon, authenticated;
grant execute on function public.hide_library_photo(uuid, text, text) to service_role;
