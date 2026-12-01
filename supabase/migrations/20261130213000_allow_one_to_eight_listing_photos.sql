alter table public.sneaker_listings
  drop constraint sneaker_listings_photo_urls_check,
  add constraint sneaker_listings_photo_urls_check
    check (cardinality(photo_urls) between 1 and 8 and array_position(photo_urls, null) is null);
