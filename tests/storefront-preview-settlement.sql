begin;
insert into auth.users(id) values
  (md5('preview-seller')::uuid),(md5('preview-top')::uuid),(md5('preview-second')::uuid),(md5('preview-no-consent')::uuid);
update public.marketplace_profiles set seller_verified=true where id=md5('preview-seller')::uuid;
update public.marketplace_profiles set stripe_customer_id='cus_PreviewTop' where id=md5('preview-top')::uuid;
update public.marketplace_profiles set stripe_customer_id='cus_PreviewSecond' where id=md5('preview-second')::uuid;

set local role anon;
do $$
begin
  assert not has_table_privilege(current_user,'public.storefront_preview_bid_consents','SELECT');
  assert not has_table_privilege(current_user,'public.storefront_preview_settlements','SELECT');
  assert not has_function_privilege(current_user,'public.prepare_storefront_preview_settlement(uuid,boolean,uuid)','EXECUTE');
end $$;
reset role;
set local role authenticated;
do $$
begin
  assert not has_table_privilege(current_user,'public.storefront_preview_bid_consents','SELECT');
  assert not has_table_privilege(current_user,'public.storefront_preview_settlements','SELECT');
  assert not has_function_privilege(current_user,'public.place_consented_storefront_bid(uuid,uuid,integer,text,text,text)','EXECUTE');
  assert not has_function_privilege(current_user,'public.claim_storefront_preview_settlement(uuid,uuid)','EXECUTE');
  assert not has_function_privilege(current_user,'public.list_due_storefront_preview_settlements(integer)','EXECUTE');
end $$;
reset role;

set local role service_role;
do $$
declare
  seller uuid:=md5('preview-seller')::uuid;
  winner uuid:=md5('preview-top')::uuid;
  runner uuid:=md5('preview-second')::uuid;
  other uuid:=md5('preview-no-consent')::uuid;
  auction uuid:=md5('preview-ended')::uuid;
  open_auction uuid:=md5('preview-open')::uuid;
  old_auction uuid:=md5('preview-old')::uuid;
  legacy uuid:=md5('preview-legacy')::uuid;
  prior timestamptz:=clock_timestamp()-interval '3 minutes';
  bid public.bids;
  first public.storefront_preview_settlements;
  second public.storefront_preview_settlements;
  tmp public.storefront_preview_settlements;
  token uuid:=md5('first-preview-lease')::uuid;
  token2 uuid:=md5('second-preview-lease')::uuid;
begin
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,
    status,storefront_starts_at,storefront_duration_seconds,ends_at)
  values(auction,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',prior,30,prior+interval '30 seconds'),
    (open_auction,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',
      prior,300,prior+interval '300 seconds'),
    (old_auction,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',
      prior-interval '2 days',30,prior-interval '2 days'+interval '30 seconds'),
    (legacy,seller,'Jordan',9,array['/fixture.webp'],'timed_auction',5000,'active',null,null,prior);

  begin
    perform public.place_consented_storefront_bid(winner,open_auction,5000,'seti_Preview','cus_Unbound','pm_PreviewTop');
    raise check_violation using message='Mismatched customer placed bid';
  exception when raise_exception then null; end;
  -- Reconciliation is safe even if the setup_intent webhook has not yet
  -- marked this exact server-verified card as saved.
  bid:=public.place_consented_storefront_bid(winner,open_auction,5000,'seti_Preview','cus_PreviewTop','pm_PreviewTop');
  assert exists(select 1 from public.storefront_preview_bid_consents where bid_id=bid.id and terms='storefront-preview-auto-v1');
  assert (public.prepare_storefront_preview_settlement(open_auction)).id is null,'Scheduled end was ignored';

  insert into public.bids(listing_id,bidder_id,amount_cents) values (auction,runner,5000) returning * into bid;
  insert into public.storefront_preview_bid_consents(bid_id,setup_intent_id,stripe_customer_id,stripe_payment_method_id)
    values(bid.id,'seti_Runner','cus_PreviewSecond','pm_PreviewSecond');
  insert into public.bids(listing_id,bidder_id,amount_cents) values (auction,winner,5500) returning * into bid;
  insert into public.storefront_preview_bid_consents(bid_id,setup_intent_id,stripe_customer_id,stripe_payment_method_id)
    values(bid.id,'seti_Winner','cus_PreviewTop','pm_PreviewTop');
  update public.sneaker_listings set high_bidder_id=winner,high_bid_cents=5500 where id=auction;
  assert exists(select 1 from public.list_due_storefront_preview_settlements() where listing_id=auction);
  begin
    perform public.relist_storefront_bid(seller,auction,null,30);
    raise check_violation using message='Relist raced eligible unprocessed preview settlement';
  exception when raise_exception then null; end;

  first:=public.prepare_storefront_preview_settlement(auction);
  assert first.buyer_id=winner and first.bid_id=bid.id and first.amount_cents=5500 and first.ordinal=1 and first.state='pending';
  assert (public.prepare_storefront_preview_settlement(auction)).id=first.id,'Close created duplicate attempt';
  tmp:=public.claim_storefront_preview_settlement(first.id,token);
  assert tmp.lease_token=token;
  assert (public.claim_storefront_preview_settlement(first.id,token2)).id is null,'Two workers took same lease';
  begin
    perform public.prepare_storefront_preview_settlement(auction,true,seller);
    raise check_violation using message='Seller offered to runner-up while first charge unresolved';
  exception when raise_exception then null; end;
  begin
    update public.storefront_preview_settlements set recovery_session_id='cs_test_PreviewFirst',recovery_until=clock_timestamp()+interval '24 hours'
      where id=first.id;
    raise sqlstate 'P0004' using message='Recovery was allowed before initial cancellation';
  exception when check_violation then null; end;
  update public.storefront_preview_settlements
    set state='recovery_open',stripe_intent_id='pi_FirstCanceled',stripe_intent_canceled_at=clock_timestamp(),
        recovery_session_id='cs_test_PreviewFirst',recovery_until=clock_timestamp()+interval '24 hours',
        lease_token=null,lease_until=null
    where id=first.id;
  begin
    perform public.prepare_storefront_preview_settlement(auction,true,seller);
    raise check_violation using message='Seller prevented first winner from using the 24-hour deadline';
  exception when raise_exception then null; end;
  begin
    perform public.relist_storefront_bid(seller,auction,null,30);
    raise check_violation using message='Relist bypassed open recovery';
  exception when raise_exception then null; end;
  update public.storefront_preview_settlements set state='expired',recovery_until=clock_timestamp()-interval '1 second'
    where id=first.id;
  begin
    perform public.prepare_storefront_preview_settlement(auction,true,other);
    raise check_violation using message='Non-seller offered a winner';
  exception when raise_exception then null; end;
  second:=public.prepare_storefront_preview_settlement(auction,true,seller);
  assert second.ordinal=2 and second.buyer_id=runner and second.amount_cents=5000
    and second.state='recovery_open' and second.stripe_intent_id is null,'Second chance tried automatic charge or chose wrong bid';
  assert (public.prepare_storefront_preview_settlement(auction,true,seller)).id=second.id;
  assert not exists(select 1 from public.orders where listing_id=auction),'Preview created a marketplace order';
  update public.storefront_preview_settlements set state='paid',paid_intent_id='pi_SecondHostedPaid' where id=second.id;
  begin
    perform public.relist_storefront_bid(seller,auction,null,30);
    raise check_violation using message='Seller relisted after sandbox winner paid';
  exception when raise_exception then null; end;
  assert (public.claim_storefront_preview_settlement(second.id,token)).id is null;

  -- A prior real Preview bid without the new consent is never charged.
  assert (public.prepare_storefront_preview_settlement(legacy)).id is null;
  insert into public.bids(listing_id,bidder_id,amount_cents) values (old_auction,winner,5000) returning * into bid;
  insert into public.storefront_preview_bid_consents(bid_id,setup_intent_id,stripe_customer_id,stripe_payment_method_id)
    values(bid.id,'seti_Old','cus_PreviewTop','pm_PreviewTop');
  update public.sneaker_listings set high_bidder_id=winner,high_bid_cents=5000 where id=old_auction;
  assert (public.prepare_storefront_preview_settlement(old_auction)).id is null,'Old preview consent became a surprise charge';
  assert public.relist_storefront_bid(seller,old_auction,null,30) is not null;
  assert (public.prepare_storefront_preview_settlement(old_auction)).id is null,'Closed relisted item entered settlement';
end $$;
rollback;
