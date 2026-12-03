-- Read-only post-migration verification. Each result must be true.
select has_function_privilege('anon', 'public.dropwatch_market_matches(text,text)', 'execute')
     and has_function_privilege('authenticated', 'public.dropwatch_market_matches(text,text)', 'execute')
       as visitor_lookup_available,
       not has_function_privilege('anon', 'public.dropwatch_catalog_match(text,text)', 'execute')
     and not has_function_privilege('authenticated', 'public.dropwatch_catalog_match(text,text)', 'execute')
     and has_function_privilege('service_role', 'public.dropwatch_catalog_match(text,text)', 'execute')
       as private_catalog_protected,
       not (select prosecdef from pg_proc where oid = 'public.dropwatch_market_matches(text,text)'::regprocedure)
       as inventory_preserves_rls,
       not exists(select 1 from public.dropwatch_market_matches('Nike', ''))
       as blank_sku_does_not_match,
       not exists (
         select 1
         from public.releases r
         cross join lateral public.dropwatch_market_matches(r.brand,r.style_code_sku) m
         left join public.sneaker_listings l on l.id=m.id
         where r.published and
           (l.id is null or l.status <> 'active' or l.listing_type not in ('buy_now','timed_auction')
            or l.ends_at <= now() or upper(btrim(l.style_code_sku)) <> r.style_key or lower(btrim(l.brand)) <> r.brand_key)
       ) as only_exact_active_marketplace_matches;
