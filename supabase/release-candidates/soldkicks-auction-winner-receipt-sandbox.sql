-- Isolated SoldKicks Sandbox, after the winner-charge paid-order candidate.
begin;
do $$ begin
  if to_regclass('soldkicks_winner_qa.paid_orders') is null or to_regclass('soldkicks_direct_qa.fixtures') is null
  then raise exception 'Missing isolated SoldKicks paid-order ledger'; end if;
end $$;

create function public.soldkicks_winner_order_receipt_qa(p_order uuid,p_buyer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when r.state='paid' and r.seller_id=o.seller_id and r.seller_account=o.stripe_account_id
      and o.payment_livemode is false and not o.is_official and not o.is_dropship
      and o.stripe_session_id is null and o.status in ('paid','awaiting_shipment','shipped','delivered')
      and r.top_bid=b.id and r.claim_key is not null and b.consent_id is not null
      and b.buyer_id=o.buyer_id and s.buyer_id=o.buyer_id and o.listing_id=f.listing_id
      and r.intent_id=w.intent_id and w.intent_id=o.stripe_payment_intent_id
      and b.amount_cents=o.amount_cents and ((b.amount_cents*7+50)/100)=o.fee_cents
    then jsonb_build_object('orderId',o.id,'buyerId',o.buyer_id,'sellerId',o.seller_id,
      'sellerAccountId',r.seller_account,'intentId',w.intent_id,'amountCents',b.amount_cents,'feeCents',o.fee_cents,
      'roundId',r.id,'bidId',b.id,'claimKey',r.claim_key,'consentId',b.consent_id,
      'customerId',b.customer_id,'paymentMethodId',b.method_id)
    else jsonb_build_object('unavailable',true) end
  from soldkicks_winner_qa.paid_orders w
  join public.orders o on o.id=w.order_id
  join soldkicks_winner_qa.order_snapshots s on s.round_id=w.round_id
  join soldkicks_winner_qa.order_fixtures f on f.round_id=w.round_id
  join soldkicks_winner_qa.rounds r on r.id=w.round_id
  join soldkicks_winner_qa.bids b on b.round_id=s.round_id and b.id=s.bid_id
  where w.order_id=p_order and o.buyer_id=p_buyer
$$;

revoke all on function public.soldkicks_winner_order_receipt_qa(uuid,uuid) from public,anon,authenticated;
grant execute on function public.soldkicks_winner_order_receipt_qa(uuid,uuid) to service_role;
commit;
