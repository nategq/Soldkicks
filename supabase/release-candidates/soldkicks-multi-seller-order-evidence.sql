-- Dormant private read only. Requires the reviewed multi-seller round map,
-- canonical order handoff, and buyer consent schema. Never a public route.
begin;
create function public.soldkicks_auction_read_multi_seller_order_evidence(p_order uuid,p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $evidence$
 select jsonb_build_object('orderId',o.id,'roundId',h.round_id,'claimKey',h.claim_key,
   'buyerId',h.buyer_id,'sellerId',h.seller_id,'sellerAccount',h.seller_account,'intentId',h.intent_id,
   'customerId',card.customer_id,'paymentMethodId',card.payment_method_id,'amountCents',h.amount_cents,
   'feeCents',h.fee_cents,'paymentLivemode',o.payment_livemode)
 from soldkicks_auction_direct.canonical_orders co
 join public.orders o on o.id=co.order_id and o.stripe_payment_intent_id=co.intent_id
 join soldkicks_auction_direct.terminal_handoffs h on h.round_id=co.round_id and h.intent_id=co.intent_id
   and h.action='paid_order' and o.buyer_id=h.buyer_id and o.seller_id=h.seller_id and o.stripe_account_id=h.seller_account
   and o.amount_cents=h.amount_cents and o.fee_cents=h.fee_cents
 join soldkicks_auction_direct.terminal_events e on e.round_id=h.round_id and e.event_id=h.initial_event
 join soldkicks_auction_direct.multi_seller_round_map m on m.round_id=h.round_id and m.listing_id=o.listing_id
   and m.seller_id=h.seller_id and m.account_id=h.seller_account
 join soldkicks_auction_direct.claims c on c.round_id=h.round_id and c.claim_key=h.claim_key and c.stripe_intent=h.intent_id
   and c.buyer_id=h.buyer_id and c.seller_id=h.seller_id and c.seller_account=h.seller_account
   and c.amount_cents=h.amount_cents and c.fee_cents=h.fee_cents
 join soldkicks_auction_direct.buyer_setup_consent card on card.round_id=m.round_id and card.room_id=m.room_id
   and card.buyer_id=c.buyer_id and card.account_id=m.account_id and card.consent_id=c.consent_id
   and card.verified_at is not null and card.payment_method_id is not null
 where co.order_id=p_order and p_actor in (o.buyer_id,o.seller_id)
   and o.seller_id<>o.buyer_id and o.payment_livemode is true
   and o.is_official is false and o.is_dropship is false
   and o.status in ('paid','awaiting_shipment','shipped','delivered')
   and soldkicks_auction_direct.multi_seller_verified(p_actor)
$evidence$;
revoke all on function public.soldkicks_auction_read_multi_seller_order_evidence(uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_read_multi_seller_order_evidence(uuid,uuid) to service_role;
commit;
