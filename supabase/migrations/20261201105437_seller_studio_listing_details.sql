-- Existing listings and older application builds use US sizing and have no color.
alter table public.sneaker_listings
  add column size_system text not null default 'US'
    check (size_system in ('US','EU')),
  add column main_color text
    check (main_color in ('Black','White','Gray','Brown','Beige','Red','Orange','Yellow','Green','Blue','Purple','Pink','Metallic','Multicolor','Other')),
  alter column model_name set default 'Sneaker',
  alter column style_code_sku set default '',
  alter column condition set default 'Not specified',
  alter column box_status set default 'Not specified',
  drop constraint sneaker_listings_brand_check,
  drop constraint sneaker_listings_style_code_sku_check,
  drop constraint sneaker_listings_us_size_check,
  drop constraint sneaker_listings_condition_check,
  drop constraint sneaker_listings_box_status_check,
  add constraint sneaker_listings_brand_check
    check (char_length(trim(brand)) between 1 and 64 and brand !~ '[[:cntrl:]]'),
  add constraint sneaker_listings_style_code_sku_check
    check (style_code_sku = '' or style_code_sku ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$'),
  add constraint sneaker_listings_us_size_check check (
    (size_system = 'US' and (
      (main_color is null and us_size between 0.5 and 30)
      or (us_size between 4 and 16 and mod(us_size, 0.5) = 0)
    ))
    or (size_system = 'EU' and us_size between 36 and 51 and mod(us_size, 0.5) = 0)
  ),
  add constraint sneaker_listings_condition_check
    check (condition in ('Not specified','Deadstock','VNDS','Pre-Owned')),
  add constraint sneaker_listings_box_status_check
    check (box_status in ('Not specified','OG All','Replacement Box','No Box'));
