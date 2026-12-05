-- Execute read-only before and after, using exact SoldKicks target aloahvgxogdhyflipppr.
select l.style_code_sku,l.status,l.price_cents,l.us_size,l.size_system,
  l.footwear_sizing,i.enabled,i.available_units,(i.supplier_id is not null) as supplier_managed
from public.sneaker_listings l join public.official_inventory i on i.listing_id=l.id
where l.is_official and l.style_code_sku in ('CT8529-108','KJ3051','KI6822')
order by l.style_code_sku;

select (select count(*) from auth.users) accounts,
  (select count(*) from public.orders) orders,
  (select count(*) from public.orders where payment_livemode is false or stripe_session_id ~ '^cs_test_') test_orders,
  (select count(*) from public.sneaker_catalog) catalog_rows,
  (select count(*) from public.sneaker_catalog where review_status='approved') approved,
  (select count(*) from public.sneaker_catalog where reference_photo_path is not null) referenced_photos,
  (select count(*) from public.sneaker_catalog where image_embedding is not null) embeddings,
  (select count(*) from storage.objects where bucket_id='sneaker-photos') footwear_files;

select p.proname,pg_get_function_identity_arguments(p.oid) signature,
  md5(pg_get_functiondef(p.oid)) function_hash,p.proacl acl
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and
  (p.proname ~ 'reserve|refund|^complete|^restore_official' or p.proname='save_official_inventory')
order by p.proname,signature;

-- Run only after successful schema migration:
-- select id,style_code,available_quantity from public.footwear_library_search(p_query=>'KJ3051',p_checkout_mode=>'official');
-- select count(*) from public.footwear_library_eligible_offers('sandbox',null); -- must remain zero
-- select count(*) from public.production_official_storefront_grouped_listing_ids(null,24,0,'men'); -- expected 3 absent a real concurrent sale
-- select has_function_privilege('anon','public.footwear_library_search(text,text,text,boolean,text,text,text,integer,integer,integer,integer,text)','execute') anon_library_rpc,
--   has_table_privilege('anon','public.buyer_feed_preferences','select') anon_buyer_preferences;
