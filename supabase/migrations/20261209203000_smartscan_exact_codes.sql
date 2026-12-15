begin;

create index if not exists sneaker_catalog_approved_style_exact_idx
  on public.sneaker_catalog (upper(btrim(style_code))) where review_status = 'approved';

-- Return at most two identities so ambiguity fails closed. Do not expose embeddings
-- or unpublished catalog/release rows. The app's origin/rate gate precedes this RPC.
create function public.smartscan_exact_codes(p_barcode text, p_styles text[])
returns table (
  id uuid, brand text, model text, colorway text, style_code text,
  retail_price_cents integer, description text, reference_photo_path text, release_id uuid
)
language sql stable security invoker set search_path = ''
as $sql$
  with matched as (
    select c.id from public.sneaker_catalog c
    join public.sneaker_catalog_barcode b on b.catalog_id = c.id
    where b.barcode = p_barcode and c.review_status = 'approved'
    union
    select c.id from public.sneaker_catalog c
    where upper(btrim(c.style_code)) = any(p_styles) and c.review_status = 'approved'
  )
  select c.id, c.brand, c.model, c.colorway, c.style_code, c.retail_price_cents,
    c.description, c.reference_photo_path,
    (select case when count(*) = 1 then (array_agg(r.id))[1] end
     from (select d.id from public.releases d where d.published
       and d.style_key = upper(btrim(c.style_code)) and d.brand_key = lower(btrim(c.brand)) limit 2) r)
  from (select matched.id from matched order by matched.id limit 2) m
  join public.sneaker_catalog c on c.id = m.id
$sql$;

revoke execute on function public.smartscan_exact_codes(text, text[]) from public, anon, authenticated;
grant execute on function public.smartscan_exact_codes(text, text[]) to service_role;

commit;
