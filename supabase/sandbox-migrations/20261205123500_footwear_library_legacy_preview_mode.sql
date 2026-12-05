-- Add checkout mode for #94 legacy test routes. No rows or existing marketplace procedures changed.
begin;
create or replace function public.footwear_library_eligible_offers(p_checkout_mode text, p_id uuid default null)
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
  where p_checkout_mode in ('official','sandbox','sandbox-official','sandbox-independent','sandbox-legacy') and l.listing_type='buy_now'
    and l.status='active' and l.moderated_at is null and l.live_moderated_at is null
    and l.product_category='sneakers' and l.stream_id is null
    and l.storefront_duration_seconds is null
    and (l.storefront_starts_at is null or l.storefront_starts_at<=statement_timestamp())
    and l.style_code_sku is not null and l.price_cents>0
    and (p_id is null or linked.catalog_id=p_id)
    and exists(select 1 from public.footwear_library_identities canonical where canonical.id=linked.catalog_id)
    and public.marketplace_listing_allows_new_trade(l.id,null)
    and (
      ( l.is_official and p_checkout_mode in ('official','sandbox','sandbox-official','sandbox-legacy') and i.enabled and i.available_units>0
        and (i.supplier_id is null or exists(
          select 1 from public.official_suppliers supplier where supplier.id=i.supplier_id and supplier.active and supplier.approved))
        -- QA fixtures can only contribute in Sandbox mode; never project them in live mode.
        and (p_checkout_mode in ('sandbox','sandbox-official') or (l.model_name not like 'Sandbox QA %' and l.listing_group_id is null))
      )
      or (p_checkout_mode in ('sandbox','sandbox-independent','sandbox-legacy') and not l.is_official and s.seller_verified
        and nullif(btrim(s.stripe_account_id),'') is not null
        and l.listing_group_id is null
        and not exists(select 1 from public.orders o where o.listing_id=l.id and o.status='pending'))
    );
$$;
commit;
