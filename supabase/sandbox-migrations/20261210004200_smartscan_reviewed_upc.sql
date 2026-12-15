begin;

-- Explicitly installed in isolated QA only; not in the automatic migration chain.
-- Authenticated browser users never receive execute privileges. The admin server
-- action supplies the signed-in reviewer; raw label photos remain private.
create schema if not exists soldkicks_smartscan_upc;
revoke all on schema soldkicks_smartscan_upc from public, anon, authenticated;
create table soldkicks_smartscan_upc.reviews (
  barcode text primary key references public.sneaker_catalog_barcode(barcode) on delete cascade,
  style_code text not null,
  size_on_label text not null,
  reviewer uuid not null,
  reviewed_at timestamptz not null default statement_timestamp()
);
alter table soldkicks_smartscan_upc.reviews enable row level security;
revoke all on soldkicks_smartscan_upc.reviews from public, anon, authenticated;

create function public.smartscan_map_reviewed_upc(
  p_catalog uuid, p_style text, p_barcode text, p_size text, p_reviewer uuid
) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  normalized text;
  existing_id uuid;
  weight_sum int;
begin
  if p_barcode is null or p_barcode !~ '^([0-9]{12}|[0-9]{13})$'
     or p_size is null or p_size !~ '^(US (Men|Women|Kids|Unisex)|EU|UK) [0-9]{1,2}([.][0-9])?$'
     or p_style is null or p_reviewer is null then
    return 'invalid';
  end if;
  if p_barcode !~ '[1-9]' then return 'invalid'; end if;
  select sum(substr(p_barcode,i,1)::int * case when (length(p_barcode)-i)%2=1 then 3 else 1 end)
  into weight_sum from generate_series(1,length(p_barcode)) i;
  if weight_sum % 10 <> 0 then return 'invalid'; end if;
  perform 1 from public.sneaker_catalog
    where id = p_catalog and style_code = p_style and review_status = 'approved' for share;
  if not found then return 'stale'; end if;

  -- UPC-A and zero-prefixed EAN/GTIN forms must not claim different identities.
  -- The write is insert only, and never rewrites an existing claim.
  normalized := lpad(p_barcode,14,'0');
  lock table public.sneaker_catalog_barcode in share row exclusive mode;
  if exists (
    select 1 from public.sneaker_catalog_barcode b
    where b.barcode ~ '^[0-9]{8,14}$' and lpad(b.barcode,14,'0') = normalized
      and b.catalog_id <> p_catalog
  ) then return 'conflict'; end if;
  select catalog_id into existing_id from public.sneaker_catalog_barcode where barcode = p_barcode;
  if found then
    if exists (select 1 from soldkicks_smartscan_upc.reviews
      where barcode=p_barcode and size_on_label<>p_size) then return 'conflict'; end if;
    return 'already_mapped';
  end if;
  if exists (select 1 from soldkicks_smartscan_upc.reviews r
    where lpad(r.barcode,14,'0')=normalized and r.size_on_label<>p_size)
  then return 'conflict'; end if;
  insert into public.sneaker_catalog_barcode(barcode,catalog_id) values(p_barcode,p_catalog);
  insert into soldkicks_smartscan_upc.reviews(barcode,style_code,size_on_label,reviewer)
    values(p_barcode,p_style,p_size,p_reviewer);
  return 'mapped';
end;
$$;
revoke execute on function public.smartscan_map_reviewed_upc(uuid,text,text,text,uuid) from public, anon, authenticated;
grant execute on function public.smartscan_map_reviewed_upc(uuid,text,text,text,uuid) to service_role;
commit;
