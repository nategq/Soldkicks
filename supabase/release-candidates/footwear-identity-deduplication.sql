-- Additive candidate only. No deletes, merges, normalization rewrites or data backfills.
-- Re-run the read-only preflight immediately before any separately approved apply.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create function public.soldkicks_footwear_identity_key(value text) returns text
language sql immutable strict parallel safe set search_path = ''
as $$ select nullif(regexp_replace(lower(value),'[^a-z0-9]','','g'),'') $$;
revoke all on function public.soldkicks_footwear_identity_key(text) from public,anon,authenticated;
grant execute on function public.soldkicks_footwear_identity_key(text) to service_role;

create unique index dropwatch_normalized_brand_style_unique on public.releases
  (public.soldkicks_footwear_identity_key(brand),public.soldkicks_footwear_identity_key(style_code_sku));
create unique index sneaker_catalog_normalized_brand_style_unique on public.sneaker_catalog
  (public.soldkicks_footwear_identity_key(brand),public.soldkicks_footwear_identity_key(style_code));

alter table public.releases add column distinct_identity_verified_url text;
alter table public.sneaker_catalog add column distinct_identity_verified_url text;
comment on column public.releases.distinct_identity_verified_url is
  'Operator-reviewed public manufacturer URL for a distinct real style sharing a normalized brand, model and color. Never assigned by an importer.';
comment on column public.sneaker_catalog.distinct_identity_verified_url is
  'Operator-reviewed public manufacturer URL for a distinct real style sharing a normalized brand, model and color. Never assigned by an importer.';

create function public.soldkicks_footwear_identity_reviewed_url(p_brand text,p_sku text,p_url text) returns boolean
language sql immutable strict parallel safe set search_path = ''
as $$
  -- The host check is a floor, not proof of identity. An authorized human must
  -- independently verify the exact printed style before recording this URL.
  select length(p_url) <= 440 and p_url ~ '^https://[a-z0-9.-]+/[A-Za-z0-9/_~.!%?&=+-]+$' and
    regexp_replace(split_part(p_url,'/',3),'^(www|us)\.','') in (
      select trusted.host from (values
        ('nike','nike.com'),('jordan','nike.com'),('adidas','adidas.com'),
        ('reebok','reebok.com'),('newbalance','newbalance.com'),('asics','asics.com'),
        ('puma','puma.com'),('timberland','timberland.com'),('gucci','gucci.com')
      ) as trusted(brand,host) where trusted.brand=p_brand)
    and exists(
      select 1 from regexp_split_to_table(split_part(split_part(p_url,'?',1),'#',1),'/') as part(segment)
      where public.soldkicks_footwear_identity_key(part.segment)=p_sku
    );
$$;
revoke all on function public.soldkicks_footwear_identity_reviewed_url(text,text,text) from public,anon,authenticated;
grant execute on function public.soldkicks_footwear_identity_reviewed_url(text,text,text) to service_role;

create function public.soldkicks_guard_public_footwear_identity() returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  candidate record;
  old_candidate record;
  variant_url text := new.distinct_identity_verified_url;
  same_name boolean;
  was_public boolean := false;
begin
  if tg_table_name='releases' then
    if not new.published then return new; end if;
    select new.id as id,new.brand as brand,new.model_name as model,new.colorway as color,new.style_code_sku as sku into candidate;
    if tg_op='UPDATE' then
      was_public:=old.published;
      select old.id as id,old.brand as brand,old.model_name as model,old.colorway as color,old.style_code_sku as sku into old_candidate;
    end if;
  elsif tg_table_name='sneaker_catalog' then
    if new.review_status is distinct from 'approved' then return new; end if;
    select new.id as id,new.brand as brand,new.model as model,new.colorway as color,new.style_code as sku into candidate;
    if tg_op='UPDATE' then
      was_public:=old.review_status='approved';
      select old.id as id,old.brand as brand,old.model as model,old.colorway as color,old.style_code as sku into old_candidate;
    end if;
  else
    raise exception 'Unexpected footwear identity source';
  end if;

  if was_public then
    if row(candidate.brand,candidate.model,candidate.color,candidate.sku,variant_url)
      is not distinct from row(old_candidate.brand,old_candidate.model,old_candidate.color,old_candidate.sku,old.distinct_identity_verified_url) then
      return new;
    end if;
  end if;

  -- BEFORE INSERT also runs for ON CONFLICT. An exact existing style already
  -- has the native unique key; normal idempotent import/upsert must reach it.
  -- If it takes the DO UPDATE branch, the UPDATE guard judges any real edit.
  if tg_op='INSERT' and tg_table_name='releases' and exists(
    select 1 from public.releases r where r.brand_key=lower(btrim(candidate.brand))
      and r.style_key=upper(btrim(candidate.sku))
  ) then return new; end if;

  candidate.brand:=public.soldkicks_footwear_identity_key(candidate.brand);
  candidate.model:=public.soldkicks_footwear_identity_key(candidate.model);
  candidate.color:=public.soldkicks_footwear_identity_key(candidate.color);
  candidate.sku:=public.soldkicks_footwear_identity_key(candidate.sku);
  if candidate.brand is null or candidate.model is null or candidate.sku is null
    or candidate.sku in ('unknown','na','none','pending','tbd','notavailable') then
    raise exception 'Unknown footwear identity cannot be published without a real style code' using errcode='23514';
  end if;

  -- A row with the same normalized SKU cannot pass the unique index. Let
  -- the native constraint report it before any softer namesake review.
  if tg_table_name='releases' then
    if exists(select 1 from public.releases r where r.id is distinct from candidate.id
      and public.soldkicks_footwear_identity_key(r.brand)=candidate.brand
      and public.soldkicks_footwear_identity_key(r.style_code_sku)=candidate.sku)
    then return new; end if;
  else
    if exists(select 1 from public.sneaker_catalog r where r.id is distinct from candidate.id
      and public.soldkicks_footwear_identity_key(r.brand)=candidate.brand
      and public.soldkicks_footwear_identity_key(r.style_code)=candidate.sku)
    then return new; end if;
  end if;

  if variant_url is not null and not coalesce(public.soldkicks_footwear_identity_reviewed_url(candidate.brand,candidate.sku,variant_url),false) then
    raise exception 'Distinct variant evidence must identify this exact SKU on the reviewed manufacturer site' using errcode='23514';
  end if;

  -- This additionally serializes competing public admissions of a complete
  -- name tuple. Incomplete colors are not guessed or treated as a match.
  if candidate.color is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(concat_ws('|',tg_table_name,candidate.brand,candidate.model,candidate.color),0));
  if tg_table_name='releases' then
    select exists(
      select 1 from public.releases r where r.id is distinct from candidate.id and r.published
        and public.soldkicks_footwear_identity_key(r.brand)=candidate.brand
        and public.soldkicks_footwear_identity_key(r.model_name)=candidate.model
        and public.soldkicks_footwear_identity_key(r.colorway)=candidate.color
        and public.soldkicks_footwear_identity_key(r.style_code_sku) is distinct from candidate.sku)
    into same_name;
  else
    select exists(
      select 1 from public.sneaker_catalog r where r.id is distinct from candidate.id and r.review_status='approved'
        and public.soldkicks_footwear_identity_key(r.brand)=candidate.brand
        and public.soldkicks_footwear_identity_key(r.model)=candidate.model
        and public.soldkicks_footwear_identity_key(r.colorway)=candidate.color
        and public.soldkicks_footwear_identity_key(r.style_code) is distinct from candidate.sku)
    into same_name;
  end if;

  if same_name and variant_url is null then
    raise exception 'Review the existing brand, model and colorway before publishing a different style' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function public.soldkicks_guard_public_footwear_identity() from public,anon,authenticated;
grant execute on function public.soldkicks_guard_public_footwear_identity() to service_role;

create trigger dropwatch_guard_public_identity before insert or update of brand,model_name,colorway,style_code_sku,published,distinct_identity_verified_url
  on public.releases for each row execute function public.soldkicks_guard_public_footwear_identity();
create trigger sneaker_catalog_guard_public_identity before insert or update of brand,model,colorway,style_code,review_status,distinct_identity_verified_url
  on public.sneaker_catalog for each row execute function public.soldkicks_guard_public_footwear_identity();

commit;
