-- Run only in the isolated SoldKicks Sandbox after the boutique migration.
begin;
do $$
declare seller uuid;
begin
  select id into seller from public.marketplace_profiles where seller_verified limit 1;
  if seller is null then raise exception 'Expected one verified sandbox fixture'; end if;
  if not has_column_privilege('anon','public.marketplace_profiles','store_social_links','SELECT')
    or not has_column_privilege('authenticated','public.marketplace_profiles','store_background_color','SELECT')
    or has_column_privilege('anon','public.marketplace_profiles','store_boutique_layout','UPDATE')
    or has_column_privilege('authenticated','public.marketplace_profiles','store_boutique_layout','UPDATE') then
    raise exception 'Unexpected storefront grants';
  end if;
  update public.marketplace_profiles
  set store_boutique_layout='live',store_background_color='#aaff22',store_avatar_path=seller::text||'/storefront/00000000-0000-0000-0000-000000000001.webp',
    store_social_links=jsonb_build_object('Instagram','https://instagram.com/testshop')
  where id=seller;
  begin
    update public.marketplace_profiles set store_boutique_layout='bad' where id=seller;
    raise exception 'Accepted unknown layout';
  exception when check_violation then null;
  end;
  begin
    update public.marketplace_profiles set store_background_color='url(unsafe)' where id=seller;
    raise exception 'Accepted invalid color';
  exception when check_violation then null;
  end;
  begin
    update public.marketplace_profiles set store_avatar_path='00000000-0000-0000-0000-000000000000/storefront/00000000-0000-0000-0000-000000000001.webp' where id=seller;
    raise exception 'Accepted another account asset path';
  exception when check_violation then null;
  end;
  begin
    update public.marketplace_profiles set store_social_links='{"Unlisted":"https://example.com"}' where id=seller;
    raise exception 'Accepted unknown social key';
  exception when check_violation then null;
  end;
end $$;
rollback;
