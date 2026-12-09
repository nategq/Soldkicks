-- Standalone, additive to the verified existing multi-seller Sandbox.
begin;
do $guard$
begin
 if current_setting('soldkicks.multi_seller_receipt_install_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:multi-seller-receipt-v1'
   or to_regnamespace('soldkicks_auction_direct') is not null
   or not exists(select 1 from soldkicks_auction_multi_test.scope
      where singleton and database_ref='uorfkmptxsgwdkezacyc' and not livemode)
   then raise exception 'Not an approved multi-seller Sandbox receipt install'; end if;
end;
$guard$;

create or replace function public.soldkicks_auction_multi_test_winner_receipt(
 p_platform text,p_origin text,p_room uuid,p_round uuid,p_buyer uuid
) returns jsonb language sql stable security definer set search_path='' as $read$
 select jsonb_build_object('roomId',r.room_id,'roundId',r.round_id,'orderId',o.id,'buyerId',h.buyer_id,
   'sellerId',h.seller_id,'sellerAccount',h.seller_account,'claimKey',h.claim_key,'intentId',h.intent_id,
   'customerId',setup.customer_id,'paymentMethodId',setup.payment_method_id,'grossCents',h.amount_cents,'feeCents',h.fee_cents)
 from soldkicks_auction_multi_test.due_rounds r
 join soldkicks_auction_multi_test.host_rooms host on host.room_id=r.room_id and host.seller_id=r.seller_id
    and host.seller_account=r.seller_account and p_buyer in (host.buyer_a,host.buyer_b)
 join soldkicks_auction_multi_test.claims c on c.round_id=r.round_id and c.buyer_id=p_buyer and c.stripe_intent is not null
    and c.seller_id=r.seller_id and c.seller_account=r.seller_account
 join soldkicks_auction_multi_test.terminal_handoffs h on h.round_id=c.round_id and h.claim_key=c.claim_key
    and h.intent_id=c.stripe_intent and h.action='paid_order'
    and row(h.buyer_id,h.seller_id,h.seller_account,h.amount_cents,h.fee_cents)
      =row(c.buyer_id,c.seller_id,c.seller_account,c.amount_cents,c.fee_cents)
 join soldkicks_auction_multi_test.terminal_events e on e.round_id=h.round_id and e.event_id=h.initial_event
 join soldkicks_auction_multi_test.canonical_orders m on m.round_id=h.round_id and m.intent_id=h.intent_id
 join soldkicks_auction_multi_test.terminal_releases t on t.round_id=h.round_id
    and t.order_id=m.order_id and t.release_action='paid_room_slot'
 join soldkicks_auction_multi_test.orders o on o.id=m.order_id and o.listing_id=r.listing_id
    and row(o.buyer_id,o.seller_id,o.stripe_account_id,o.amount_cents,o.fee_cents,o.stripe_payment_intent_id)
       =row(h.buyer_id,h.seller_id,h.seller_account,h.amount_cents,h.fee_cents,h.intent_id)
 join soldkicks_auction_multi_test.buyer_setup_consent setup on setup.round_id=c.round_id and setup.buyer_id=c.buyer_id
    and setup.room_id=r.room_id and setup.consent_id=c.consent_id and setup.account_id=c.seller_account and setup.state='ready'
 where r.room_id=p_room and r.round_id=p_round and r.state='paid_terminal'
   and o.payment_livemode is false and o.is_official is false and o.is_dropship is false
   and o.stripe_session_id is null and o.status in ('paid','awaiting_shipment','shipped','delivered')
   and public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin)->>'state'='sandbox_verified'
$read$;
revoke all on function public.soldkicks_auction_multi_test_winner_receipt(text,text,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_test_winner_receipt(text,text,uuid,uuid,uuid)
 to service_role;
commit;
