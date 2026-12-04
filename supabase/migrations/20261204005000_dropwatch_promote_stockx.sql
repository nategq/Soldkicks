begin;

-- The browse adapter may return identity only. Do not invent launch dates,
-- convert a provider identifier into a style code, or auto-confirm resale metadata.
create function public.dropwatch_promote_stockx_releases() returns integer
language sql security invoker set search_path='' as $$
  with eligible as (
    select c.brand_key, c.style_key, p.brand, p.model_name, p.colorway, p.style_code_sku,
      p.release_date, p.retail_price_cents, p.source_url
    from public.dropwatch_stockx_catalog c
    cross join lateral jsonb_to_record(c.product) as p(brand text, model_name text, colorway text,
      style_code_sku text, release_date date, retail_price_cents integer, source_url text)
    where p.brand in ('Jordan','Nike','adidas','Reebok','New Balance','ASICS','Gucci')
      and c.brand_key=lower(p.brand)
      and p.style_code_sku ~ '^[A-Z0-9][A-Z0-9 ._/-]{2,63}$'
      and c.style_key=regexp_replace(p.style_code_sku,'[^A-Z0-9]','','g')
      and p.release_date between '2000-01-01' and '2099-12-31'
      and length(p.model_name) between 1 and 120
      and p.source_url ~ '^https://stockx[.]com/[a-z0-9-]{1,240}$'
      and not exists (
        select 1 from public.releases r where r.brand_key=c.brand_key
          and regexp_replace(r.style_key,'[^A-Z0-9]','','g')=c.style_key
      )
  ), inserted as (
    insert into public.releases(brand,model_name,colorway,style_code_sku,release_date,retail_price_cents,
      source_url,status,published,calendar_archive)
    select brand,model_name,colorway,style_code_sku,release_date,retail_price_cents,
      source_url,'rumored',true,true from eligible
    on conflict (brand_key,style_key) do nothing returning 1
  ) select count(*)::integer from inserted;
$$;
revoke all on function public.dropwatch_promote_stockx_releases() from public,anon,authenticated;
grant execute on function public.dropwatch_promote_stockx_releases() to service_role;

notify pgrst, 'reload schema';
commit;
