-- RELEASE CANDIDATE — DO NOT APPLY without owner approval after verified
-- backup/restore. All-footwear category + release date for SmartScan.
-- Unknown stays null (displayed "Unverified"); never backfill by guessing
-- from model names — admin-reviewed backfill only.
begin;
alter table public.sneaker_catalog
  add column if not exists footwear_category text
    check (footwear_category is null or footwear_category in
      ('sneakers','running','basketball','boots','dress','sandals','loafers','other')),
  add column if not exists release_date date;
commit;
-- After applying: expand scanCatalogFields in
-- src/lib/public-smartscan-entry.ts with footwear_category,release_date.
