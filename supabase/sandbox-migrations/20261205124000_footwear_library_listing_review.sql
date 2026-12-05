-- Read-only staff queue derived from active listings. No listings or catalog records are changed.
begin;
create function public.footwear_library_listing_review(p_limit integer default 20)
returns table(brand text,model text,style_code text,reason text,listing_count bigint)
language sql stable security invoker set search_path='' as $$
 with active as (
   select l.brand,l.model_name,upper(nullif(btrim(l.style_code_sku),'')) style_code,
     (select count(distinct coalesce(target.id,c.id))
      from public.sneaker_catalog c
      left join public.smartscan_catalog_aliases a on a.duplicate_catalog_id=c.id and a.enabled
      left join public.sneaker_catalog target on target.id=a.canonical_catalog_id and target.review_status='approved'
      where c.review_status='approved' and lower(btrim(c.brand))=lower(btrim(l.brand))
        and upper(btrim(c.style_code))=upper(nullif(btrim(l.style_code_sku),''))) matches
   from public.sneaker_listings l
   where l.status='active' and l.moderated_at is null and l.live_moderated_at is null
     and l.product_category='sneakers'
 ), review as (
   select min(a.brand) brand,min(a.model_name) model,a.style_code,
    case when a.style_code is null then 'missing_code'
         when a.matches>1 then 'ambiguous_code' else 'unverified_code' end reason,count(*) listing_count
   from active a where a.matches<>1
   group by lower(a.brand),lower(a.model_name),a.style_code,a.matches
 )
 select r.brand,r.model,r.style_code,r.reason,r.listing_count from review r
 order by r.listing_count desc,lower(r.brand),lower(r.model),r.style_code
 limit least(greatest(coalesce(p_limit,20),1),100)
$$;
revoke all on function public.footwear_library_listing_review(integer) from public,anon,authenticated;
grant execute on function public.footwear_library_listing_review(integer) to service_role;
commit;
