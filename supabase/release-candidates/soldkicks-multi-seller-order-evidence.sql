-- Dormant private read only. Requires the reviewed multi-seller round map,
-- live multi-seller terminal ledger, and buyer proofs. Never a browser-callable RPC.
begin;
create function public.soldkicks_auction_read_multi_seller_order_evidence(p_order uuid,p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $evidence$
 select jsonb_build_object('orderId',o.id,'roundId',d.round_id,'claimKey',c.claim_key,
   'buyerId',c.buyer_id,'sellerId',r.seller_id,'sellerAccount',r.seller_account,'intentId',c.intent_id,
   'customerId',card.customer_id,'paymentMethodId',card.method_id,'amountCents',c.amount_cents,
   'feeCents',c.fee_cents,'paymentLivemode',o.payment_livemode)
 from soldkicks_auction_direct.multi_live_disposition d
 join public.orders o on o.id=d.order_id and d.outcome='paid'
 join soldkicks_auction_direct.multi_live_rounds r on r.round_id=d.round_id and r.state='claimed'
 join soldkicks_auction_direct.multi_live_claims c on c.round_id=r.round_id and c.intent_id=o.stripe_payment_intent_id
 join soldkicks_auction_direct.multi_live_terminal h on h.round_id=r.round_id and h.intent_id=c.intent_id
   and h.claim_key=c.claim_key and h.action='paid_order'
 join soldkicks_auction_direct.multi_live_terminal_events e on e.round_id=h.round_id and e.event_id=h.initial_event
 join soldkicks_auction_direct.multi_seller_round_map m on m.round_id=r.round_id and m.room_id=r.room_id
   and m.listing_id=r.listing_id and m.seller_id=r.seller_id and m.account_id=r.seller_account
 join soldkicks_auction_direct.multi_live_buyer_proofs card on card.round_id=r.round_id and card.buyer_id=c.buyer_id
   and card.seller_account=r.seller_account and card.consent_id=c.consent_id
 where d.order_id=p_order and p_actor in (o.buyer_id,o.seller_id)
   and o.seller_id<>o.buyer_id and o.payment_livemode is true
   and o.is_official is false and o.is_dropship is false
   and o.status in ('paid','awaiting_shipment','shipped','delivered')
   and soldkicks_auction_direct.multi_live_order_matches(r.round_id,o)
   and soldkicks_auction_direct.multi_seller_verified(p_actor)
$evidence$;
revoke all on function public.soldkicks_auction_read_multi_seller_order_evidence(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_read_multi_seller_order_evidence(uuid,uuid) to service_role;
commit;
