-- Run only against a disposable database after applying the homepage migration.
begin;

insert into auth.users(id)
select md5('round-robin-seller-'||seller)::uuid from generate_series(1,55) seller;

insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,created_at)
select md5('rr-'||seller||'-'||pair)::uuid,md5('round-robin-seller-'||seller)::uuid,
  'Jordan','S'||seller||'-'||pair,9,array['/fixture.webp'],'buy_now',10000,'active',
  timestamptz '2026-01-01 00:00:00Z'+make_interval(mins=>pair*5+(6-seller))
from generate_series(1,5) seller cross join generate_series(1,100) pair;

-- These listings are newer than every included pair.
insert into public.sneaker_listings(seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,is_official)
values
  (md5('round-robin-seller-1')::uuid,'Jordan','Official',9,array['/fixture.webp'],'buy_now',9999,'active',true),
  (md5('round-robin-seller-1')::uuid,'Jordan','Timed',9,array['/fixture.webp'],'timed_auction',9999,'active',false),
  (md5('round-robin-seller-1')::uuid,'Jordan','Live',9,array['/fixture.webp'],'live_auction',9999,'active',false),
  (md5('round-robin-seller-1')::uuid,'Jordan','Sold',9,array['/fixture.webp'],'buy_now',9999,'sold',false);

-- Seller 2's second pair is newer than seller 1's second pair. Seller order stays consistent across rounds.
update public.sneaker_listings set created_at=timestamptz '2026-01-01 08:23:30Z' where id=md5('rr-2-99')::uuid;

set local role anon;
do $$
declare all_cards jsonb; page jsonb;
begin
  all_cards:=public.home_independent_sneakers(500);
  page:=public.home_independent_sneakers(20)||public.home_independent_sneakers(20,20)
    ||public.home_independent_sneakers(20,40);
  assert jsonb_array_length(all_cards)=50 and page=all_cards,'exactly 50 cards across three pages';
  assert public.home_independent_sneakers(50,50)='[]'::jsonb,'offset cannot exceed homepage cap';
  assert not exists (
    select 1 from jsonb_array_elements(all_cards) with ordinality c(card,n)
    where card->>'model_name' <> 'S'||((n-1)%5+1)||'-'||(100-(n-1)/5)
  ),'every seller leads and backfill follows the same seller order each round';
  assert (select count(distinct card->>'id') from jsonb_array_elements(page) card)=50,'no duplicate listings';
  assert all_cards->0->'seller' ? 'username','seller username is public';
  assert not (all_cards->0 ? 'wholesale_cents'),'private costs absent';
  assert not has_table_privilege('public.official_inventory','select');
end
$$;
reset role;

-- Selling the latest pair surfaces the next one. Sellers with no more pairs are skipped.
update public.sneaker_listings set status='sold' where seller_id=md5('round-robin-seller-1')::uuid and not is_official and listing_type='buy_now';
update public.sneaker_listings set status='active' where id=md5('rr-1-99')::uuid;
do $$
declare cards jsonb:=public.home_independent_sneakers(6);
begin
  assert cards->4->>'model_name'='S1-99','sold-out head falls back to remaining active pair';
  assert cards->5->>'model_name'='S2-99','round two starts at the first seller';
  assert (select count(*) from jsonb_array_elements(public.home_independent_sneakers(50)) card
    where card->>'seller_id'=md5('round-robin-seller-1')::uuid::text)=1,'skip exhausted sellers';
end
$$;

-- More than 50 sellers means the newest 50 sellers get one card each.
insert into public.sneaker_listings(seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,created_at)
select md5('round-robin-seller-'||seller)::uuid,'Jordan','New seller '||seller,9,array['/fixture.webp'],
  'buy_now',10000,'active',timestamptz '2026-02-01 00:00:00Z'+make_interval(mins=>seller)
from generate_series(6,55) seller;
do $$
declare cards jsonb:=public.home_independent_sneakers(50);
begin
  assert cards->0->>'model_name'='New seller 55' and cards->49->>'model_name'='New seller 6';
  assert (select count(distinct card->>'seller_id') from jsonb_array_elements(cards) card)=50;
end
$$;

update public.sneaker_listings set status='sold'
where listing_type='buy_now' and not is_official and model_name not in ('New seller 6','New seller 7');
do $$
begin
  assert jsonb_array_length(public.home_independent_sneakers(50))=2,'short inventory ends without filler';
end
$$;
rollback;
