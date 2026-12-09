-- Dormant service-only read after multi-seller enrollment and canonical buyer
-- setup/shipping/stock. No writer, admission, pilot or Stripe changes.
begin;
create function public.soldkicks_auction_read_multi_seller_winner_auth_claim(p_room uuid,p_round uuid,p_buyer uuid)
returns jsonb language sql stable security definer set search_path='' as $scope$
 select proof.payload
 from soldkicks_auction_direct.multi_seller_round_map m
 join soldkicks_auction_direct.due_rounds r on r.round_id=m.round_id and r.room_id=m.room_id and r.listing_id=m.listing_id
   and r.seller_id=m.seller_id and r.seller_account=m.account_id and r.state='claimed'
 join soldkicks_auction_direct.claims c on c.round_id=m.round_id and c.seller_id=m.seller_id and c.seller_account=m.account_id
   and c.buyer_id=p_buyer and c.state='charging' and c.stripe_intent is not null
 join public.live_streams room on room.id=m.room_id and room.seller_id=m.seller_id and room.moderation_ended_at is null
 join public.sneaker_listings lot on lot.id=m.listing_id and lot.seller_id=m.seller_id and lot.listing_type='live_auction'
   and lot.status='active' and lot.is_official is false and lot.is_dropship is false
 join soldkicks_auction_direct.winner_stock_reservations s on s.round_id=m.round_id and s.room_id=m.room_id
   and s.listing_id=m.listing_id and s.claim_key=c.claim_key
 join soldkicks_auction_direct.order_shipping_snapshot ship on ship.round_id=m.round_id and ship.claim_key=c.claim_key
   and ship.buyer_id=c.buyer_id and ship.bid_id=c.bid_id and ship.consent_id=c.consent_id
 join soldkicks_auction_direct.buyer_setup_consent card on card.round_id=m.round_id and card.room_id=m.room_id
   and card.buyer_id=c.buyer_id and card.account_id=m.account_id and card.consent_id=c.consent_id
   and card.state='ready' and card.verified_at is not null
 cross join lateral(select public.soldkicks_auction_read_multi_seller_claim(m.round_id,c.claim_key) payload) proof
 where m.room_id=p_room and m.round_id=p_round and soldkicks_auction_direct.multi_seller_verified(p_buyer)
   and public.marketplace_listing_allows_new_trade(m.listing_id,p_buyer) is true
   and soldkicks_auction_direct.order_address_ok(ship.shipping) is true
   and not exists(select 1 from soldkicks_auction_direct.terminal_handoffs t where t.round_id=m.round_id)
   and proof.payload->>'customerId'=card.customer_id and proof.payload->>'paymentMethodId'=card.payment_method_id
$scope$;
revoke all on function public.soldkicks_auction_read_multi_seller_winner_auth_claim(uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_read_multi_seller_winner_auth_claim(uuid,uuid,uuid)
 to service_role;
commit;
