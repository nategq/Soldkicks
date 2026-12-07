-- Review independently; apply only to the verified SoldKicks production project.
begin;
create table public.soldkicks_live_direct_seller_pilot (
  profile_id uuid primary key references public.marketplace_profiles(id),
  consent_version text not null check(consent_version='soldkicks-live-direct-onboarding-v1'),
  consent_at timestamptz not null default clock_timestamp(),
  stripe_account_id text unique check(stripe_account_id ~ '^acct_[A-Za-z0-9]{4,100}$')
);
alter table public.soldkicks_live_direct_seller_pilot enable row level security;
revoke all on public.soldkicks_live_direct_seller_pilot from public,anon,authenticated,service_role;
grant select,insert,update on public.soldkicks_live_direct_seller_pilot to service_role;
commit;
