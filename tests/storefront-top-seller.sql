-- Run against the disposable fixture after both storefront timed bids and Top Seller migrations.
begin;
insert into auth.users(id)
values (md5('top-1')::uuid),(md5('top-2')::uuid),(md5('top-3')::uuid),(md5('top-bidder')::uuid);
update public.marketplace_profiles set is_top_seller=true
where id in (md5('top-1')::uuid,md5('top-3')::uuid);

insert into public.sneaker_listings(
  id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,created_at,is_official
)
select md5(name)::uuid,md5(seller)::uuid,'Fixture',name,9,array['/fixture.webp'],'buy_now',9000,'active',now()-age,official
from (values
  ('Top fixed latest','top-1',interval '1 hour',false),('Top fixed older','top-1',interval '3 hours',false),
  ('Regular fixed latest','top-2',interval '2 hours',false),('Regular fixed older','top-2',interval '4 hours',false),
  ('Official stays separate','top-1',interval '1 hour',true)
) fixture(name,seller,age,official);

insert into public.sneaker_listings(
  id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,created_at,
  storefront_starts_at,storefront_duration_seconds,ends_at,high_bid_cents,high_bidder_id
)
select md5(name)::uuid,md5(seller)::uuid,'Fixture',name,9,array['/fixture.webp'],'timed_auction',5000,'active',now()-interval '5 hours',
  now()+start_delta,seconds,now()+start_delta+seconds*interval '1 second',
  case when name='Top timed preferred' then 7500 end,
  case when name='Top timed preferred' then md5('top-bidder')::uuid end
from (values
  ('Top timed preferred','top-1',interval '-10 minutes',1800),
  ('Top timed second','top-1',interval '-10 minutes',3600),
  ('Top timed scheduled','top-1',interval '1 hour',1800),
  ('Top timed expired','top-1',interval '-2 hours',1800),
  ('Regular timed','top-2',interval '-10 minutes',1800),
  ('Top timed without fixed','top-3',interval '-10 minutes',1800)
) fixture(name,seller,start_delta,seconds);

insert into public.sneaker_listings(
  seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,ends_at
) values(md5('top-1')::uuid,'Fixture','Legacy timed excluded',9,array['/fixture.webp'],'timed_auction',5000,'active',now()+interval '3 hours');

set local role anon;
do $$
declare
  first_round jsonb:=public.home_independent_sneakers(3,0);
  rows jsonb:=public.home_independent_sneakers(50,0);
begin
  assert not has_column_privilege('public.marketplace_profiles','is_top_seller','update');
  assert first_round=public.home_independent_sneakers(1,0)||public.home_independent_sneakers(2,1),'paging remains consistent';
  assert first_round->0->>'model_name'='Top timed preferred','one open timed lead uses regular seller slot';
  assert first_round @> '[{"model_name":"Top timed preferred","top_seller_bid":true,"high_bid_cents":7500}]';
  assert first_round @> '[{"model_name":"Regular fixed latest","top_seller_bid":false}]','other sellers retain their first turn';
  assert first_round @> '[{"model_name":"Top timed without fixed","top_seller_bid":true}]';
  assert (select count(distinct v->>'seller_id') from jsonb_array_elements(first_round) v)=3;
  assert rows @> '[{"model_name":"Top fixed latest"},{"model_name":"Top fixed older"},{"model_name":"Regular fixed older"},{"model_name":"Top timed second","top_seller_bid":true}]';
  assert not first_round @> '[{"model_name":"Top timed second"}]','later bids do not displace first seller turns';
  assert rows->3->>'model_name'='Top fixed latest','fixed price has the first later turn';
  assert rows->4->>'model_name'='Regular fixed older','regular seller keeps their ordinary second fixed slot';
  assert rows->5->>'model_name'='Top timed second','second timed bid joins the seller’s later rotation';
  assert jsonb_array_length(public.home_independent_sneakers(900,0))<=50;
  assert not exists (
    select from jsonb_array_elements(rows) v where v->>'model_name' in
      ('Top timed scheduled','Top timed expired','Regular timed','Legacy timed excluded','Official stays separate')
  );
  assert public.home_sneakers(true,10) @> '[{"model_name":"Official stays separate"}]';
end $$;
reset role;

set local role authenticated;
do $$
begin
  assert not has_column_privilege('public.marketplace_profiles','is_top_seller','update');
  begin
    update public.marketplace_profiles set is_top_seller=true where id=md5('top-2')::uuid;
    raise check_violation using message='Seller was able to self-assign designation';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
update public.marketplace_profiles set is_top_seller=false where id=md5('top-1')::uuid;
set local role anon;
do $$
declare page jsonb:=public.home_independent_sneakers(50,0);
begin
  assert page @> '[{"model_name":"Top fixed latest"}]';
  assert not page @> '[{"model_name":"Top timed preferred"}]' and not page @> '[{"model_name":"Top timed second"}]',
    'unassign removes homepage eligibility for all timed bids';
end $$;
reset role;
rollback;
