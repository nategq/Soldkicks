-- Run on SoldKicks isolated Sandbox only after the separate library migration.
-- Read-only real data checks; no catalog changes, reservations or secrets.
begin read only;
select count(*)>=71 as expected_catalog_minimum from public.footwear_library_sitemap(null,5000);
select exists(select 1 from public.footwear_library_search(p_query=>'804-4200') where style_code='804-4200') as sku_lookup;
select exists(select 1 from public.footwear_library_search(p_query=>'198328687260') where style_code='KJ3051') as barcode_lookup;
select exists(select 1 from public.footwear_library_search(p_query=>'Thorogod') where style_code='804-4200') as reasonable_typo_lookup;
select exists(select 1 from public.footwear_library_search(p_query=>'Lightblaze Evo') where style_code='KJ3051') as partial_lookup;
select exists(select 1 from public.footwear_library_search(p_query=>'Tobacco',p_category=>'boots') where style_code='804-4200') as color_and_category;
select bool_and(available_quantity=0) as disabled_checkout_does_not_claim_stock from public.footwear_library_brands();
select bool_and(available_quantity=0) as out_of_stock_stays_visible
  from public.footwear_library_search(p_query=>'804-4200');
select (public.footwear_library_product(id)->'reference_photo_paths') ? 'catalog/THOROGOOD-804-4200-0-shoe.jpg' as approved_photo
  from public.footwear_library_search(p_query=>'804-4200') where style_code='804-4200';
select not has_function_privilege('anon','public.footwear_library_inventory_audit(text)','EXECUTE') as audit_private,
       not has_function_privilege('authenticated','public.footwear_library_product(uuid,text)','EXECUTE') as mode_server_controlled;
rollback;
