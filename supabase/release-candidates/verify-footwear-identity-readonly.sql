-- Read-only preflight, run as a trusted operator against the explicitly chosen
-- SoldKicks database. This script does not depend on installing the candidate.
with products as (
  select 'dropwatch' relation,brand,model_name model,colorway,style_code_sku sku,published publicly_visible from public.releases
  union all
  select 'footwear_library',brand,model,colorway,style_code,review_status='approved' from public.sneaker_catalog
), identities as (
  select *,
    nullif(regexp_replace(lower(brand),'[^a-z0-9]','','g'),'') b,
    nullif(regexp_replace(lower(model),'[^a-z0-9]','','g'),'') m,
    nullif(regexp_replace(lower(colorway),'[^a-z0-9]','','g'),'') c,
    nullif(regexp_replace(lower(sku),'[^a-z0-9]','','g'),'') k
  from products
), counts as (
  select relation,count(*) rows,count(*) filter(where publicly_visible) public_rows,
    count(*) filter(where c is null) missing_colorways,
    count(*) filter(where k is null or k in ('unknown','na','none','pending','tbd','notavailable')) unknown_styles
  from identities group by relation
), duplicates as (
  select relation,'normalized brand/style' as case_type,array_agg(distinct sku order by sku) skus,count(*) rows,
    count(*) filter(where publicly_visible) public_rows
  from identities where b is not null and k is not null group by relation,b,k having count(*)>1
  union all
  select relation,'normalized brand/model/colorway',array_agg(distinct sku order by sku),count(*),
    count(*) filter(where publicly_visible)
  from identities where b is not null and m is not null and c is not null group by relation,b,m,c having count(*)>1
)
select jsonb_build_object(
  'counts',coalesce((select jsonb_agg(to_jsonb(counts) order by relation) from counts),'[]'::jsonb),
  'duplicates',coalesce((select jsonb_agg(to_jsonb(duplicates) order by relation,case_type,skus) from duplicates),'[]'::jsonb)
) as identity_preflight;
