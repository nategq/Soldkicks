begin;
set local lock_timeout = '5s';

alter table public.marketplace_profiles
  add column if not exists store_live_position text not null default 'top-right'
  check (store_live_position in ('top-right','top-left','top-banner'));
grant select (store_live_position) on public.marketplace_profiles to anon, authenticated;

commit;
