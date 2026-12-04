-- Disposable database only, after applying the marketplace rotation migration.
begin;

insert into auth.users(id)
select md5('browse-seller-'||seller)::uuid from generate_series(1,12) seller;
insert into public.sneaker_listings(
  id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,created_at,is_official
)
select md5('browse-'||seller||'-'||pair)::uuid,md5('browse-seller-'||seller)::uuid,
  'FixtureBrowse','Pair '||seller||'-'||pair,9,array['/fixture.webp'],'buy_now',10000,'active',
  timestamptz '2026-01-01 00:00:00Z'+make_interval(mins=>pair),
  seller=1 and pair=3
from generate_series(1,12) seller cross join generate_series(1,3) pair;

insert into public.sneaker_listings(seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,ends_at)
values
  (md5('browse-seller-1')::uuid,'FixtureBrowse','Live only',9,array['/fixture.webp'],'live_auction',9999,'active',null),
  (md5('browse-seller-1')::uuid,'FixtureBrowse','Sold only',9,array['/fixture.webp'],'buy_now',9999,'sold',null),
  (md5('browse-seller-1')::uuid,'FixtureBrowse','Timed expired',9,array['/fixture.webp'],'timed_auction',9999,'active',now()-interval '1 hour'),
  (md5('browse-seller-1')::uuid,'FixtureBrowse','Timed open',9,array['/fixture.webp'],'timed_auction',9999,'active',now()+interval '1 hour');

insert into public.sneaker_listings(
  seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,product_category,apparel_size,is_dropship,shipping_min_days,shipping_max_days
) values (
  md5('browse-seller-1')::uuid,'FixtureBrowse','Hoodie',4,array['/fixture.webp'],'buy_now',9999,'active','streetwear','XL',true,3,5
);

set local role anon;
do $$
declare
  before jsonb:=public.marketplace_rotated_items('sneakers','buy_now','FixtureBrowse',10,0);
  after jsonb:=public.marketplace_rotated_items('sneakers','buy_now','FixtureBrowse',10,10);
  whole jsonb:=public.marketplace_rotated_items('sneakers','buy_now','FixtureBrowse',20,0);
  timed jsonb:=public.marketplace_rotated_items('sneakers','timed_auction','FixtureBrowse',10,0);
  apparel jsonb:=public.marketplace_rotated_items('streetwear','all','HOODIE FixtureBrowse',10,0);
begin
  assert before||after=whole,'pagination retains the exact seller order';
  assert jsonb_array_length(before)=10,'preview does not return more than the requested limit';
  assert (select count(distinct entry->>'seller_id') from jsonb_array_elements(before) entry)=10,
    'one card per seller until every eligible seller has a turn';
  assert (select count(distinct entry->>'seller_id') from jsonb_array_elements(
    public.marketplace_rotated_items('sneakers','buy_now','FixtureBrowse',12,0)) entry)=12,
    'no seller repeats in the first round';
  assert (select count(distinct entry->>'id') from jsonb_array_elements(whole) entry)=20,'no pagination duplicates';
  assert whole @> '[{"is_official":true}]','Official drops stay discoverable';
  assert not exists(select from jsonb_array_elements(whole) entry
    where entry->>'model_name' in ('Live only','Sold only','Timed expired','Hoodie')),'only eligible browse inventory';
  assert timed @> '[{"model_name":"Timed open"}]' and jsonb_array_length(timed)=1,'expired timed auctions excluded';
  assert apparel @> '[{"model_name":"Hoodie","apparel_size":"XL"}]' and jsonb_array_length(apparel)=1,
    'streetwear remains public with the correct size and case-insensitive, multi-word search';
  assert whole->0->'seller' ? 'username' and not (whole->0 ? 'wholesale_cents'),'only public card data';
  assert jsonb_array_length(public.marketplace_rotated_items('sneakers','all','FixtureBrowse',200,0))=25,
    'public requests cannot exceed the server-side limit';
end
$$;
reset role;

-- A sale exposes the next available pair without lifting or changing the homepage policy.
update public.sneaker_listings set status='sold' where id=md5('browse-2-3')::uuid;
set local role anon;
do $$
begin
  assert public.marketplace_rotated_items('sneakers','buy_now','FixtureBrowse',12,0) @> '[{"model_name":"Pair 2-2"}]';
end $$;
reset role;

rollback;
