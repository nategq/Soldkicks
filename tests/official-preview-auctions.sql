-- Disposable Postgres only. Fixed fixture addresses and invented Stripe IDs.
begin;
insert into auth.users(id) values (md5('oa-admin')::uuid),(md5('oa-one')::uuid),(md5('oa-two')::uuid),(md5('oa-three')::uuid);
insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,price_cents,status)
values(md5('oa-normal')::uuid,md5('oa-admin')::uuid,'Nike',9,array['/fixture.webp'],'buy_now',10000,'active');
insert into public.live_streams(id,seller_id,title,status,pinned_listing_id)
values(md5('oa-room')::uuid,md5('oa-admin')::uuid,'Existing fixture stream','live',md5('oa-normal')::uuid);
set local role authenticated;
do $$ begin
  assert not has_function_privilege('public.create_official_preview_auction(uuid,uuid,timestamptz,integer,text,uuid)','execute');
  assert not has_function_privilege('public.finalize_official_preview_auction(uuid,uuid,text,integer)','execute');
  assert not has_table_privilege('public.official_preview_bids','select');
  assert not has_table_privilege('public.official_preview_auctions','select');
end $$;
reset role;
do $$
declare
  owner_id uuid:=md5('oa-admin')::uuid;
  buyer1 uuid:=md5('oa-one')::uuid;
  buyer2 uuid:=md5('oa-two')::uuid;
  buyer3 uuid:=md5('oa-three')::uuid;
  bid1 uuid:=md5('oa-bid1')::uuid;
  bid2 uuid:=md5('oa-bid2')::uuid;
  bid3 uuid:=md5('oa-bid3')::uuid;
  bid4 uuid:=md5('oa-bid4')::uuid;
  bid5 uuid:=md5('oa-bid5')::uuid;
  bid6 uuid:=md5('oa-bid6')::uuid;
  bid7 uuid:=md5('oa-bid7')::uuid;
  bid8 uuid:=md5('oa-bid8')::uuid;
  room uuid:=md5('oa-room')::uuid;
  ordinary uuid:=md5('oa-normal')::uuid;
  auction uuid;
  second_auction uuid;
  third_auction uuid;
  purchase uuid;
  buy_now public.orders;
  supplier uuid;
  drop_id uuid;
  direct_id uuid;
  direct_id2 uuid;
  result jsonb;
  ship jsonb:='{"name":"Fixture Buyer","email":"not-stored@example.test","address":{"country":"US","line1":"1 Fixture Lane","city":"Fixture City","state":"NY","postal_code":"10001"}}';
  item jsonb:='{"brand":"Jordan","model_name":"Official Auction Fixture","us_size":9,"size_system":"US","condition":"Deadstock",
    "box_status":"OG All","price_cents":10000,"photo_urls":["/fixture.webp"]}';
  cutoff timestamptz:=clock_timestamp()+interval '2 hours';
begin
  begin
    perform public.create_official_preview_auction(ordinary,owner_id,clock_timestamp()+interval '5 minutes',1000,'timed',null);
    raise check_violation using message='Independent inventory must not be auctioned here';
  exception when raise_exception then null; end;
  supplier:=public.set_official_supplier(null,'Fixture Supplier','',true,true);
  drop_id:=public.soldkicks_create_official_dropship(owner_id,item,
    jsonb_build_object('approved_supplier',supplier,'reference','fixture','shipping',300,'fulfillment',200,'units',1,'enabled',true),
    '{"supplier_name":"Frozen Supplier","supplier_sku":"FIRST","supplier_cost_cents":2600,"shipping_min_days":5,"shipping_max_days":8}');
  begin
    perform public.create_official_preview_auction(drop_id,buyer2,clock_timestamp()+interval '5 minutes',1000,'timed',null);
    raise check_violation using message='Not the owning admin';
  exception when raise_exception then null; end;
  begin
    perform public.create_official_preview_auction(drop_id,owner_id,clock_timestamp()+interval '1 hour',1000,'live',room);
    raise check_violation using message='Live duration exceeds ten minutes';
  exception when raise_exception then null; end;
  result:=public.create_official_preview_auction(drop_id,owner_id,clock_timestamp()+interval '9 minutes',1000,'live',room);
  auction:=(result->>'auction_id')::uuid;
  assert result->>'status'='open' and (result->>'room_id')::uuid=room;
  assert (select pinned_listing_id=ordinary from public.live_streams where id=room),'Preview lot must not touch legacy room pin';
  assert (select available_units from public.official_inventory where listing_id=drop_id)=0;
  assert (select status='queued' from public.sneaker_listings where id=drop_id);
  begin
    perform public.reserve_official_live_checkout(buyer1,drop_id);
    raise check_violation using message='Buy Now cannot claim the unit reserved for the lot';
  exception when raise_exception then null; end;
  assert public.close_official_preview_auction(auction)->>'status'='open','No early capture';
  assert public.begin_official_preview_bid(auction,buyer1,bid1,1000,ship,'cus_fixtureA','pm_fixtureA')->>'status'='pending';
  assert public.begin_official_preview_bid(auction,buyer1,bid1,1000,ship,'cus_fixtureA','pm_fixtureA')->>'status'='pending';
  begin
    perform public.begin_official_preview_bid(auction,buyer1,bid1,1001,ship,'cus_fixtureA','pm_fixtureA');
    raise check_violation using message='Idempotency cannot change scope';
  exception when raise_exception then null; end;
  begin
    perform public.begin_official_preview_bid(auction,buyer1,bid4,1100,ship,'cus_fixtureA','pm_fixtureA');
    raise check_violation using message='Only one pending/active hold for the same buyer';
  exception when raise_exception then null; end;
  -- Definitive provider cancellation/decline is recorded, not ranked.
  assert public.accept_official_preview_bid(auction,bid1,'pi_declined',1000,null)->>'status'='releasing';
  assert public.release_official_preview_bid(auction,bid1,'pi_declined')->>'status'='released';
  assert not (select accepted_at is not null from public.official_preview_bids where bid_id=bid1);
  assert public.begin_official_preview_bid(auction,buyer1,bid2,1000,ship,'cus_fixtureA','pm_fixtureA')->>'status'='pending';
  result:=public.accept_official_preview_bid(auction,bid2,'pi_holdA',1000,cutoff);
  assert result->>'status'='held' and not ((result->'bid') ? 'shipping');
  begin
    perform public.begin_official_preview_bid(auction,buyer2,bid3,1499,ship,'cus_fixtureB','pm_fixtureB');
    raise check_violation using message='Exact next amount is current plus 500 cents';
  exception when raise_exception then null; end;
  perform public.begin_official_preview_bid(auction,buyer3,bid7,1500,ship,'cus_fixtureC','pm_fixtureC');
  assert public.begin_official_preview_bid(auction,buyer2,bid3,1500,ship,'cus_fixtureB','pm_fixtureB')->>'status'='pending';
  result:=public.accept_official_preview_bid(auction,bid3,'pi_holdB',1500,cutoff);
  assert result->>'status'='held' and (result->'release'->0->>'bid_id')::uuid=bid2;
  assert public.accept_official_preview_bid(auction,bid7,'pi_staleSibling',1500,cutoff)->>'status'='releasing';
  assert public.begin_official_preview_bid(auction,buyer3,bid7,1500,ship,'cus_fixtureC','pm_fixtureC')
    ->'release'->0->>'stripe_intent_id'='pi_staleSibling','Exact replay yields durable release work';
  perform public.release_official_preview_bid(auction,bid7,'pi_staleSibling');
  perform public.begin_official_preview_bid(auction,buyer3,bid8,2000,ship,'cus_fixtureC','pm_fixtureC');
  assert public.accept_official_preview_bid(auction,bid8,'pi_shortWindow',2000,
    clock_timestamp()+interval '60 minutes')->>'status'='releasing','Hold must cover close plus a full hour';
  perform public.release_official_preview_bid(auction,bid8,'pi_shortWindow');
  begin
    perform public.begin_official_preview_bid(auction,buyer1,bid4,2000,ship,'cus_fixtureA','pm_fixtureA');
    raise check_violation using message='Outbid buyer must wait for verified cancellation';
  exception when raise_exception then null; end;
  assert public.release_official_preview_bid(auction,bid2,'pi_holdA')->>'status'='released';
  assert public.begin_official_preview_bid(auction,buyer1,bid4,2000,ship,'cus_fixtureA','pm_fixtureA')->>'status'='pending';

  update public.official_inventory set wholesale_cents=9999 where listing_id=drop_id;
  update soldkicks_fulfillment_private.listing_suppliers set supplier_name='Changed',supplier_sku='SECOND' where listing_id=drop_id;
  update public.official_preview_auctions set created_at=clock_timestamp()-interval '2 minutes',ends_at=clock_timestamp()-interval '1 minute'
    where id=auction;
  result:=public.close_official_preview_auction(auction);
  assert result->>'status'='closing' and (result->'pending'->0->>'bid_id')::uuid=bid4;
  begin
    perform public.expire_official_preview_auction(auction);
    raise check_violation using message='Network unknown is not evidence of cancellation';
  exception when raise_exception then null; end;
  result:=public.accept_official_preview_bid(auction,bid4,'pi_late',2000,cutoff);
  assert result->>'status'='releasing' and result->'release'->0->>'stripe_intent_id'='pi_late';
  result:=public.close_official_preview_auction(auction);
  assert result->>'status'='capture_pending' and result->'winner'->>'stripe_intent_id'='pi_holdB';
  assert result->'winner'->>'amount_cents'='1500' and result->'release'->0->>'stripe_intent_id'='pi_late';
  assert result=public.close_official_preview_auction(auction),'Close replay must commit the same winner';
  perform public.release_official_preview_bid(auction,bid4,'pi_late');
  purchase:=(select order_id from public.official_preview_auctions where id=auction);
  begin
    perform public.finalize_official_preview_auction(auction,bid3,'pi_holdB',1499);
    raise check_violation using message='Wrong received amount';
  exception when raise_exception then null; end;
  begin
    update public.orders set payment_livemode=true where id=purchase;
    raise raise_exception using message='Auction order must be Sandbox';
  exception when check_violation then null; end;
  begin
    update public.orders set stripe_session_id='cs_test_wrongRepair' where id=purchase;
    raise raise_exception using message='Legacy Checkout cannot attach to a Preview auction';
  exception when check_violation then null; end;
  perform set_config('soldkicks.listing_takedown','hide:'||drop_id::text,true);
  update public.sneaker_listings set moderated_at=clock_timestamp() where id=drop_id;
  result:=public.finalize_official_preview_auction(auction,bid3,'pi_holdB',1500);
  assert result->>'status'='captured' and (result->>'order_id')::uuid=purchase;
  assert result=public.finalize_official_preview_auction(auction,bid3,'pi_holdB',1500);
  assert (select status='awaiting_shipment' and is_official and is_dropship and not payment_livemode and stripe_session_id is null
    and amount_cents=1500 and fee_cents=0 and stripe_account_id='' and shipping->'address'->>'postal_code'='10001' and not (shipping ? 'email')
    from public.orders where id=purchase);
  assert (select wholesale_cents=2600 and shipping_cents=300 and fulfillment_cents=200 and payment_intent_id='pi_holdB'
    from public.official_order_details where order_id=purchase);
  assert (select supplier_name='Frozen Supplier' and supplier_sku='FIRST' and shipping_min_days=5
    from soldkicks_fulfillment_private.order_suppliers where order_id=purchase);
  assert (select available_units=0 from public.official_inventory where listing_id=drop_id);
  assert public.soldkicks_fulfill_dropship(purchase,owner_id,true,'TEST supplier order','UPS','1Z0000000000000000');
  assert (select status='shipped' from public.orders where id=purchase);
  assert (select supplier_order_id='TEST supplier order' from soldkicks_fulfillment_private.order_suppliers where order_id=purchase);

  direct_id:=public.save_official_inventory(owner_id,null,item,null,'fixture',100,0,0,2,true);
  second_auction:=(public.create_official_preview_auction(direct_id,owner_id,clock_timestamp()+interval '9 minutes',1000,'timed',null)->>'auction_id')::uuid;
  perform public.begin_official_preview_bid(second_auction,buyer1,bid5,1000,ship,'cus_fixtureA','pm_fixtureA');
  perform public.accept_official_preview_bid(second_auction,bid5,'pi_cancelWinner',1000,cutoff);
  update public.official_preview_auctions set created_at=clock_timestamp()-interval '2 minutes',ends_at=clock_timestamp()-interval '1 minute'
    where id=second_auction;
  assert public.close_official_preview_auction(second_auction)->>'status'='capture_pending';
  buy_now:=public.reserve_market_checkout(buyer1,direct_id,null,false,true);
  assert buy_now.official_preview_auction_id is null and buy_now.status='pending';
  assert (select available_units=0 from public.official_inventory where listing_id=direct_id);
  perform public.release_official_preview_bid(second_auction,bid5,'pi_cancelWinner');
  assert public.expire_official_preview_auction(second_auction)->>'status'='expired';
  assert public.expire_official_preview_auction(second_auction)->>'status'='expired';
  assert (select available_units=1 from public.official_inventory where listing_id=direct_id),'Stock returns exactly once';
  assert (select status='active' from public.sneaker_listings where id=direct_id);
  assert (select status='expired' from public.orders where official_preview_auction_id=second_auction);
  assert (select status='pending' from public.orders where id=buy_now.id);

  direct_id2:=public.save_official_inventory(owner_id,null,item,null,'fixture',100,0,0,1,true);
  third_auction:=(public.create_official_preview_auction(direct_id2,owner_id,clock_timestamp()+interval '9 minutes',1000,'timed',null)->>'auction_id')::uuid;
  perform public.begin_official_preview_bid(third_auction,buyer3,bid6,1000,ship,'cus_fixtureC','pm_fixtureC');
  perform public.release_official_preview_bid(third_auction,bid6,null); -- Fixture proves absent PI.
  update public.official_preview_auctions set created_at=clock_timestamp()-interval '2 minutes',ends_at=clock_timestamp()-interval '1 minute'
    where id=third_auction;
  assert public.close_official_preview_auction(third_auction)->>'status'='no_winner';
  assert public.expire_official_preview_auction(third_auction)->>'status'='expired';
  assert not exists(select 1 from public.orders where official_preview_auction_id=third_auction);
end $$;
rollback;
