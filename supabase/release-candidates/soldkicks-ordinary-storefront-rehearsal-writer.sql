-- Dormant Sandbox-only listing writer. Requirements: existing canonical tables,
-- private scope/fence/admission candidates and a separately verified Sandbox
-- SQL runner. Do not install on Production or attach to any active route.
begin;

do $install$
begin
  if current_setting('soldkicks.ordinary_storefront_writer_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-writer-v1'
  then raise exception 'Ordinary storefront Sandbox writer install scope is missing'; end if;
end;
$install$;

-- A narrowly scoped definer permits a future trusted, authenticated server
-- caller to execute this operation without raw listing/ledger write access.
-- No role gets this privilege here. The future caller must independently
-- verify the exact DB project and pin the protected Preview and signed claims.
create function soldkicks_ordinary_auction_review.create_scheduled_storefront_listing(
  p_item jsonb, p_starts_at timestamptz, p_duration_seconds integer
) returns uuid language plpgsql security definer set search_path = '' as $fn$
declare
  actor uuid;
  new_listing uuid;
  item record;
  photo_url text;
  prefix constant text := 'https://uorfkmptxsgwdkezacyc.supabase.co/storage/v1/object/public/sneaker-photos/';
  owner_prefix text;
  photo_path text;
  observed_at timestamptz := clock_timestamp();
begin
  if current_setting('soldkicks.ordinary_storefront_writer_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-writer-v1'
  then raise exception 'Ordinary storefront Sandbox writer is unavailable'; end if;

  actor := auth.uid();
  if actor is null or not exists (select 1 from auth.users u where u.id = actor
    and u.email_confirmed_at is not null and u.is_anonymous is false)
    or public.marketplace_user_trade_restricted(actor) then
    raise exception 'Verify an eligible seller account before scheduling a storefront auction';
  end if;

  -- Reuse the canonical 30-second through seven-day scheduling rules.
  -- This fixture's admission is pre-open only, so a future start is required.
  if p_starts_at is null or not isfinite(p_starts_at) or p_starts_at <= observed_at
    or p_duration_seconds is null or p_duration_seconds not between 30 and 604800 then
    raise exception 'Choose a valid future storefront start and duration';
  end if;

  -- Input is the canonical listing route's validated merchandise projection,
  -- not its raw HTTP payload. Ownership/mode/type/stock fields are not inputs.
  if p_item is null or jsonb_typeof(p_item) is distinct from 'object' or octet_length(p_item::text) > 16384 then
    raise exception 'Invalid verified storefront listing payload';
  end if;
  if exists (select 1 from jsonb_object_keys(p_item) keys(k) where not (k = any(array[
    'brand','model_name','style_code_sku','size_system','us_size','footwear_sizing','main_color',
    'condition','box_status','price_cents','description','retail_price_cents','photo_urls','authenticity_attested'
  ]))) or p_item->'authenticity_attested' is distinct from 'true'::jsonb then
    raise exception 'Invalid verified storefront listing payload';
  end if;
  select * into item from jsonb_to_record(p_item) as r(
    brand text, model_name text, style_code_sku text, size_system text, us_size numeric,
    footwear_sizing text, main_color text, condition text, box_status text, price_cents integer,
    description text, retail_price_cents integer, photo_urls text[]
  );
  if item.brand is null or length(btrim(item.brand)) not between 1 and 64 or item.brand ~ '[[:cntrl:]]'
    or length(btrim(coalesce(nullif(item.model_name,''),'Sneaker'))) not between 1 and 100
    or coalesce(item.style_code_sku,'') !~ '^(?:[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63})?$'
    or item.size_system is null or item.size_system not in ('US','EU') or item.us_size is null
    or mod(item.us_size,0.5) <> 0
    or (item.size_system = 'US' and item.us_size not between 4 and 16)
    or (item.size_system = 'EU' and item.us_size not between 36 and 51)
    or (item.footwear_sizing is not null and item.footwear_sizing not in ('mens','womens'))
    or item.main_color is null or item.condition is null or item.condition = 'Not specified'
    or item.price_cents is null or item.price_cents not between 500 and 1000000
    or length(coalesce(item.description,'')) > 2000 or item.photo_urls is null
    or cardinality(item.photo_urls) not between 1 and 8
    or cardinality(item.photo_urls) <> (select count(distinct u) from unnest(item.photo_urls) photos(u))
    then raise exception 'Invalid verified storefront listing payload'; end if;

  owner_prefix := prefix || actor::text || '/';
  foreach photo_url in array item.photo_urls loop
    if left(photo_url,length(owner_prefix)) is distinct from owner_prefix
      or substring(photo_url from length(owner_prefix)+1) !~ '^[A-Za-z0-9_-]+[.](jpg|png|webp)$'
      or length(substring(photo_url from length(prefix)+1)) > 200 then
      raise exception 'Use existing sneaker photos uploaded by this seller';
    end if;
    photo_path := substring(photo_url from length(prefix)+1);
    if not exists (select 1 from storage.objects o where o.bucket_id = 'sneaker-photos' and o.name = photo_path) then
      raise exception 'Use existing sneaker photos uploaded by this seller';
    end if;
  end loop;

  insert into public.sneaker_listings (
    seller_id,brand,model_name,style_code_sku,size_system,us_size,footwear_sizing,main_color,condition,box_status,
    price_cents,buy_now_cents,description,retail_price_cents,photo_urls,listing_type,status,ends_at,
    storefront_starts_at,storefront_duration_seconds,storefront_drop_notify_requested,
    is_official,is_dropship,ordinary_buy_now
  ) values (
    actor,btrim(item.brand),btrim(coalesce(nullif(item.model_name,''),'Sneaker')),coalesce(item.style_code_sku,''),
    item.size_system,item.us_size,item.footwear_sizing,item.main_color,item.condition,coalesce(item.box_status,'Not specified'),
    item.price_cents,null,nullif(btrim(item.description),''),item.retail_price_cents,item.photo_urls,'timed_auction','active',
    p_starts_at + make_interval(secs => p_duration_seconds),p_starts_at,p_duration_seconds,false,
    false,false,false
  ) returning id into new_listing;

  -- False is converted to an exception, rolling back the listing itself.
  -- The isolated fixture deliberately requests no scheduled notification.
  if not soldkicks_ordinary_auction_review.admit_new_storefront_listing(new_listing,actor,false) then
    raise exception 'Ordinary storefront listing admission failed';
  end if;
  return new_listing;
end;
$fn$;

revoke all on function soldkicks_ordinary_auction_review.create_scheduled_storefront_listing(jsonb,timestamptz,integer)
  from public, anon, authenticated, service_role;
commit;
