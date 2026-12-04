-- Foreign test onboarding is not the canonical account used for marketplace sales.
-- Existing US connections and verified profiles are not backfilled or reset.
alter table public.marketplace_profiles
  add column stripe_account_country text,
  add column stripe_preview_account_id text,
  add column stripe_preview_country text,
  add constraint seller_stripe_country_format check (
    stripe_account_country is null or
    (stripe_account_id is not null and stripe_account_country ~ '^[A-Z]{2}$')
  ),
  add constraint seller_stripe_us_listing check (
    not seller_verified or stripe_account_country is null or stripe_account_country = 'US'
  ),
  add constraint seller_stripe_preview_country check (
    (stripe_preview_account_id is null and stripe_preview_country is null)
    or (
      stripe_preview_account_id ~ '^acct_[A-Za-z0-9]+$'
      and stripe_preview_account_id is not null and stripe_preview_country is not null
      and stripe_preview_country in (
        'AT','BE','BG','CA','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT',
        'LV','LI','LT','LU','MT','NL','NO','PL','PT','RO','SK','SI','ES','SE','CH','GB'
      )
      and stripe_preview_account_id is distinct from stripe_account_id
    )
  );

create unique index seller_stripe_preview_account_unique
  on public.marketplace_profiles(stripe_preview_account_id)
  where stripe_preview_account_id is not null;

revoke select (stripe_account_country, stripe_preview_account_id, stripe_preview_country),
       update (stripe_account_country, stripe_preview_account_id, stripe_preview_country)
  on public.marketplace_profiles from anon, authenticated;
