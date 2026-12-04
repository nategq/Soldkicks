begin;

create function public.dropwatch_dashboard_photo_queue()
returns table(target_id uuid,brand text,model_name text,style_code_sku text,release_date date,
  kind text,publisher text,photo_url text)
language sql stable security invoker set search_path='' as $$
  with pending as (
    select r.id,r.brand,r.model_name,r.style_code_sku,r.release_date,'stockx'::text,'StockX'::text,
      c.product->>'stockx_photo_candidate_url' as photo
    from public.releases r join public.dropwatch_stockx_catalog c on c.brand_key=r.brand_key
      and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g')
    where r.published and r.image_path is null and r.stockx_image_url is null
      and length(c.product->>'stockx_photo_candidate_url')<=2048
      and c.product->>'stockx_photo_candidate_url' ~* '^https://images[.]stockx[.]com/images/[^/%?#]+[.](jpe?g|png|webp)([?][^#]*)?$'
    union all
    select r.id,r.brand,r.model_name,r.style_code_sku,r.release_date,'rss',c.publisher,c.image_url
    from public.releases r join public.dropwatch_rss_photo_candidates c on r.id=c.release_id
      and c.brand_key=r.brand_key and c.style_key=r.style_key
    where r.published and r.image_path is null and r.image_url is null
  )
  select * from pending
  order by case lower(brand) when 'jordan' then 0 when 'nike' then 1 else 2 end, release_date nulls last, id, photo
  limit 200;
$$;
revoke all on function public.dropwatch_dashboard_photo_queue() from public,anon,authenticated;
grant execute on function public.dropwatch_dashboard_photo_queue() to service_role;

-- Match the exact URLs the administrator was shown. New or changed candidates
-- must be reviewed again; existing uploads and publications are not replaced.
create function public.dropwatch_publish_dashboard_photos(selection jsonb) returns integer
language sql security invoker set search_path='' as $$
  with exact_selection as (
    select q.target_id,lower(btrim(q.brand)) as brand_key,upper(btrim(q.style_code_sku)) as style_key,
      max(q.photo_url) filter(where q.kind='stockx') as stockx_url,
      max(q.photo_url) filter(where q.kind='rss') as rss_url
    from public.dropwatch_dashboard_photo_queue() q
    join jsonb_to_recordset(selection) s(target_id uuid,kind text,photo_url text)
      on s.target_id=q.target_id and s.kind=q.kind and s.photo_url=q.photo_url
    group by q.target_id,q.brand,q.style_code_sku
  ), changed as (
    update public.releases r set
      stockx_image_url=coalesce(r.stockx_image_url,s.stockx_url),
      image_url=coalesce(r.image_url,s.rss_url)
    from exact_selection s
    where r.id=s.target_id and r.brand_key=s.brand_key and r.style_key=s.style_key
      and r.published and r.image_path is null and
      ((r.stockx_image_url is null and s.stockx_url is not null) or
       (r.image_url is null and s.rss_url is not null))
    returning (s.stockx_url is not null and r.stockx_image_url=s.stockx_url)::int
            + (s.rss_url is not null and r.image_url=s.rss_url)::int as attached
  )
  select coalesce(sum(attached),0)::integer from changed;
$$;
revoke all on function public.dropwatch_publish_dashboard_photos(jsonb) from public,anon,authenticated;
grant execute on function public.dropwatch_publish_dashboard_photos(jsonb) to service_role;

notify pgrst,'reload schema';
commit;
