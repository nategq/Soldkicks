-- Only rehearse on isolated SoldKicks (uorfkmptxsgwdkezacyc).
-- Additive read model. Does not insert/update/delete any catalog or inventory row.
begin;
set local lock_timeout='5s';
create extension if not exists pg_trgm with schema extensions;

create table public.footwear_library_metadata (
  catalog_id uuid primary key references public.sneaker_catalog(id),
  category text not null default 'unknown' check (category in ('sneakers','boots','dress_shoes','casual','designer','other','unknown')),
  aliases text not null default '' check (length(aliases)<=400)
);
alter table public.footwear_library_metadata enable row level security;
revoke all on table public.footwear_library_metadata from public,anon,authenticated;
grant select,insert,update on table public.footwear_library_metadata to service_role;

create index footwear_catalog_public_search_idx on public.sneaker_catalog
using gin ((lower(brand||' '||model||' '||coalesce(colorway,'')||' '||style_code)) extensions.gin_trgm_ops)
where review_status='approved';
create index footwear_catalog_public_brand_code_idx
on public.sneaker_catalog (lower(btrim(brand)),upper(btrim(style_code)))
where review_status='approved';
create index footwear_listing_active_code_idx
on public.sneaker_listings (lower(btrim(brand)),upper(btrim(style_code_sku)))
where listing_type='buy_now' and status='active' and moderated_at is null and live_moderated_at is null;
create index footwear_pending_order_lookup_idx on public.orders(listing_id) where status='pending';

-- A reviewed alias, not fuzzy matching, can combine historically duplicated identities.
create view public.footwear_library_identities with (security_invoker=true) as
select c.id,c.brand,c.model,c.colorway,c.style_code,c.retail_price_cents,c.description,
  case when c.reference_photo_path ~* '^catalog/[a-z0-9][a-z0-9._-]{0,120}\.(webp|jpg|jpeg|png)$' then c.reference_photo_path end reference_photo_path,
  coalesce(m.category, case when c.model ~* '\mboots?\M' then 'boots' else 'unknown' end) category,
  lower(c.brand||' '||c.model||' '||coalesce(c.colorway,'')||' '||c.style_code) search_name
from public.sneaker_catalog c
left join public.footwear_library_metadata m on m.catalog_id=c.id
where c.review_status='approved' and not exists (
  select 1 from public.smartscan_catalog_aliases a
  join public.sneaker_catalog target on target.id=a.canonical_catalog_id and target.review_status='approved'
  where a.duplicate_catalog_id=c.id and a.enabled
);
revoke all on public.footwear_library_identities from public,anon,authenticated;
grant select on public.footwear_library_identities to service_role;

-- This is a projection, never a stock cache: checkout remains the sole inventory writer.
-- Variant rows represent separately purchasable sizes; legacy independent rows are one pair.
-- No active auction/live copy can add units. Conflicting exact identities fail closed.
create function public.footwear_library_eligible_offers(p_checkout_mode text, p_id uuid default null)
returns table (
  catalog_id uuid,listing_id uuid,seller_id uuid,seller_name text,is_official boolean,
  size numeric,size_system text,condition text,asking_price_cents integer,available_quantity integer
)
language sql stable security invoker set search_path='' as $$
  select linked.catalog_id,l.id,
    case when l.is_official then null::uuid else l.seller_id end,
    case when l.is_official then 'SoldKicks Official Drops' else coalesce(nullif(btrim(s.store_name),''),nullif(btrim(s.username),''),'SoldKicks seller') end,
    l.is_official,l.us_size,l.size_system,l.condition,l.price_cents,
    case when l.is_official then i.available_units else 1 end
  from public.sneaker_listings l
  left join public.official_inventory i on i.listing_id=l.id and l.is_official
  left join public.marketplace_profiles s on s.id=l.seller_id and not l.is_official
  cross join lateral (
    select min(candidate.catalog_id::text)::uuid as catalog_id
    from (
      select distinct coalesce(target.id,c.id) as catalog_id
      from public.sneaker_catalog c
      left join public.smartscan_catalog_aliases a on a.duplicate_catalog_id=c.id and a.enabled
      left join public.sneaker_catalog target on target.id=a.canonical_catalog_id and target.review_status='approved'
      where c.review_status='approved' and lower(btrim(c.brand))=lower(btrim(l.brand))
        and upper(btrim(c.style_code))=upper(btrim(l.style_code_sku))
    ) candidate
    having count(*)=1
  ) linked
  where p_checkout_mode in ('official','sandbox','sandbox-official','sandbox-independent') and l.listing_type='buy_now'
    and l.status='active' and l.moderated_at is null and l.live_moderated_at is null
    and l.product_category='sneakers' and l.stream_id is null
    and l.storefront_duration_seconds is null
    and (l.storefront_starts_at is null or l.storefront_starts_at<=statement_timestamp())
    and l.style_code_sku is not null and l.price_cents>0
    and (p_id is null or linked.catalog_id=p_id)
    and exists(select 1 from public.footwear_library_identities canonical where canonical.id=linked.catalog_id)
    and public.marketplace_listing_allows_new_trade(l.id,null)
    and (
      ( l.is_official and p_checkout_mode in ('official','sandbox','sandbox-official') and i.enabled and i.available_units>0
        and (i.supplier_id is null or exists(
          select 1 from public.official_suppliers supplier where supplier.id=i.supplier_id and supplier.active and supplier.approved))
        -- QA fixtures can only contribute in Sandbox mode; never project them in live mode.
        and (p_checkout_mode in ('sandbox','sandbox-official') or (l.model_name not like 'Sandbox QA %' and l.listing_group_id is null))
      )
      or (p_checkout_mode in ('sandbox','sandbox-independent') and not l.is_official and s.seller_verified
        and nullif(btrim(s.stripe_account_id),'') is not null
        and l.listing_group_id is null
        and not exists(select 1 from public.orders o where o.listing_id=l.id and o.status='pending'))
    );
$$;

create function public.footwear_library_search(
  p_query text default null,p_brand text default null,p_category text default null,p_in_stock boolean default false,
  p_size text default null,p_size_system text default null,p_condition text default null,
  p_min_retail integer default null,p_max_retail integer default null,p_offset integer default 0,p_limit integer default 24,
  p_checkout_mode text default 'none'
) returns table (
  id uuid,brand text,model text,colorway text,style_code text,category text,description text,retail_price_cents integer,
  reference_photo_path text,available_quantity bigint
)
language sql stable security invoker set search_path='' as $$
  with phrase as (
    select nullif(lower(btrim(left(p_query,80))),'') term
  ), offers as (
    select o.catalog_id,sum(o.available_quantity)::bigint quantity,
      bool_or((p_size is null or o.size::text=btrim(p_size) or o.size=case
           when p_size ~ '^[0-9]{1,3}(\.[0-9]{1,3})?$' then p_size::numeric end)
        and (p_size_system is null or upper(o.size_system)=upper(left(p_size_system,10)))
        and (p_condition is null or lower(o.condition)=lower(left(p_condition,40)))) matching
    from public.footwear_library_eligible_offers(p_checkout_mode) o group by o.catalog_id
  )
  select c.id,c.brand,c.model,c.colorway,c.style_code,c.category,left(c.description,1000),c.retail_price_cents,
    c.reference_photo_path, coalesce(o.quantity,0)
  from public.footwear_library_identities c cross join phrase q
  left join offers o on o.catalog_id=c.id
  where (p_brand is null or lower(c.brand)=lower(left(p_brand,80)))
    and (p_category is null or c.category=left(p_category,30))
    and (p_min_retail is null or c.retail_price_cents>=greatest(p_min_retail,0))
    and (p_max_retail is null or c.retail_price_cents<=p_max_retail)
    and (not coalesce(p_in_stock,false) or o.quantity>0)
    and ((p_size is null and p_size_system is null and p_condition is null) or o.matching)
    and (q.term is null or (length(q.term)>=2 and (
      c.search_name like '%'||replace(replace(replace(q.term,'\','\\'),'%','\%'),'_','\_')||'%'
      or (length(q.term)>=4 and q.term operator(extensions.<%) c.search_name)
      or exists(select 1 from public.footwear_library_metadata m where m.catalog_id=c.id and
        strpos(lower(m.aliases),q.term)>0)
      or exists(select 1 from public.sneaker_catalog_barcode b
        left join public.smartscan_catalog_aliases a on a.duplicate_catalog_id=b.catalog_id and a.enabled
        where coalesce(a.canonical_catalog_id,b.catalog_id)=c.id and b.barcode=q.term)
      or exists(select 1 from public.smartscan_catalog_aliases a join public.sneaker_catalog old on old.id=a.duplicate_catalog_id
        where a.enabled and a.canonical_catalog_id=c.id and old.review_status='approved' and lower(old.style_code)=q.term)
    )))
  order by (q.term is not null and lower(c.style_code)=q.term) desc,
           (q.term is not null and lower(c.model)=q.term) desc,
           lower(c.brand),lower(c.model),c.id
  offset greatest(coalesce(p_offset,0),0) limit least(greatest(coalesce(p_limit,24),1),61);
$$;

create function public.footwear_library_brands(p_checkout_mode text default 'none')
returns table (brand text,available_quantity bigint)
language sql stable security invoker set search_path='' as $$
  with stock as (
    select catalog_id,sum(o.available_quantity)::bigint quantity from public.footwear_library_eligible_offers(p_checkout_mode) o group by catalog_id
  )
  select min(c.brand),coalesce(sum(s.quantity),0)::bigint
  from public.footwear_library_identities c left join stock s on c.id=s.catalog_id
  group by lower(c.brand) order by lower(c.brand);
$$;

create function public.footwear_library_product(p_id uuid,p_checkout_mode text default 'none')
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'id',c.id,'brand',c.brand,'model',c.model,'colorway',c.colorway,'style_code',c.style_code,'category',c.category,
    'description',left(c.description,1000),'retail_price_cents',c.retail_price_cents,'reference_photo_path',c.reference_photo_path,
    'available_quantity',coalesce(stock.total,0),'offers',coalesce(stock.offers,'[]'::jsonb),
    'reference_photo_paths',coalesce(media.paths,'[]'::jsonb),
    'barcodes',coalesce((select jsonb_agg(b.barcode order by b.barcode) from public.sneaker_catalog_barcode b
      where b.catalog_id=c.id and b.barcode ~ '^[0-9]{8,14}$'),'[]'::jsonb))
  from public.footwear_library_identities c
  left join lateral (
    with relevant as materialized (select o.* from public.footwear_library_eligible_offers(p_checkout_mode,p_id) o)
    select (select sum(o.available_quantity)::bigint from relevant o) total,
      (select jsonb_agg(to_jsonb(offer)-'catalog_id' order by offer.asking_price_cents,offer.listing_id)
       from (select * from relevant order by asking_price_cents,listing_id limit 250) offer) offers
  ) stock on true
  left join lateral (
    select jsonb_agg(thumb.path order by thumb.path is distinct from c.reference_photo_path,thumb.path) paths from (
      select c.reference_photo_path path where c.reference_photo_path is not null
      union
      select a.reference_photo_path from public.smartscan_verified_angles a where a.catalog_id=c.id and a.approved
        and a.reference_photo_path ~* '^catalog/[a-z0-9][a-z0-9._-]{0,120}\.(webp|jpg|jpeg|png)$'
    ) thumb
  ) media on true
  where c.id=p_id;
$$;

create function public.footwear_library_sitemap(p_after uuid default null,p_limit integer default 2000,p_prefix text default null)
returns table(id uuid) language sql stable security invoker set search_path='' as $$
  select c.id from public.footwear_library_identities c
  where (p_after is null or c.id>p_after)
    and (p_prefix is null or case when p_prefix ~ '^[0-9A-Fa-f]{1,2}$' then
      c.id >= (rpad(p_prefix,8,'0')||'-0000-0000-0000-000000000000')::uuid
      and c.id <= (rpad(p_prefix,8,'f')||'-ffff-ffff-ffff-ffffffffffff')::uuid
      else false end)
  order by c.id
  limit least(greatest(coalesce(p_limit,2000),1),5000);
$$;


-- Admin health only. Candidate rows include all active Buy Now listings,
-- while purchasable rows reflect the trusted caller's checkout mode.
create function public.footwear_library_inventory_audit(p_checkout_mode text default 'none')
returns table(candidate_rows bigint,matched_purchasable_rows bigint,missing_sku_rows bigint,
              unmatched_sku_rows bigint,ambiguous_sku_rows bigint)
language sql stable security invoker set search_path='' as $$
  with candidates as (
    select l.style_code_sku, x.match_count
    from public.sneaker_listings l
    cross join lateral (
      select count(distinct coalesce(target.id,c.id)) match_count
      from public.sneaker_catalog c
      left join public.smartscan_catalog_aliases a on a.duplicate_catalog_id=c.id and a.enabled
      left join public.sneaker_catalog target on target.id=a.canonical_catalog_id and target.review_status='approved'
      where c.review_status='approved' and lower(btrim(c.brand))=lower(btrim(l.brand))
        and upper(btrim(c.style_code))=upper(btrim(l.style_code_sku))
    ) x
    where l.listing_type='buy_now' and l.status='active' and l.moderated_at is null and l.live_moderated_at is null
      and l.product_category='sneakers' and l.stream_id is null and l.storefront_duration_seconds is null
  )
  select count(*),(select count(*) from public.footwear_library_eligible_offers(p_checkout_mode)),
    count(*) filter(where nullif(btrim(style_code_sku),'') is null),
    count(*) filter(where nullif(btrim(style_code_sku),'') is not null and match_count=0),
    count(*) filter(where match_count>1)
  from candidates;
$$;

revoke all on function public.footwear_library_eligible_offers(text,uuid),
  public.footwear_library_search(text,text,text,boolean,text,text,text,integer,integer,integer,integer,text),
  public.footwear_library_brands(text),public.footwear_library_product(uuid,text),public.footwear_library_sitemap(uuid,integer,text),
  public.footwear_library_inventory_audit(text)
  from public,anon,authenticated;
grant execute on function public.footwear_library_eligible_offers(text,uuid),
  public.footwear_library_search(text,text,text,boolean,text,text,text,integer,integer,integer,integer,text),
  public.footwear_library_brands(text),public.footwear_library_product(uuid,text),public.footwear_library_sitemap(uuid,integer,text),
  public.footwear_library_inventory_audit(text)
  to service_role;
commit;
