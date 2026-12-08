-- Dormant additive entry after the #150 durable settlement, order handoff,
-- and stock gate candidates. No seller/account configuration is changed.
begin;
create function public.soldkicks_auction_consume_verified_terminal(
  p_round uuid,p_claim uuid,p_event text,p_intent text,p_action text
) returns text language plpgsql security definer set search_path='' as $apply$
declare saved text; paid jsonb;
begin
  saved:=public.soldkicks_auction_queue_verified_terminal(p_round,p_claim,p_event,p_intent,p_action);
  if saved not in ('applied','duplicate') then return 'review'; end if;
  -- A signed zero-capture cancellation makes a private review job only. An
  -- independently fenced room/listing relist consumer is not yet installed.
  if p_action='zero_capture_relist' then return saved; end if;
  paid:=public.soldkicks_auction_apply_paid_handoff(p_round);
  if paid->>'outcome' not in ('applied','duplicate') or paid->>'orderId' is null then
    raise exception using errcode='P1008',message='Atomic auction order unavailable';
  end if;
  return case when paid->>'outcome'='duplicate' then 'duplicate' else 'applied' end;
exception when sqlstate 'P1008' then
  -- Roll back event, handoff and order as a unit on a missing canonical order.
  return 'review';
end;
$apply$;
revoke all on function public.soldkicks_auction_consume_verified_terminal(uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_consume_verified_terminal(uuid,uuid,text,text,text) to service_role;

-- Only exact buyer-owned, fulfilled canonical orders can request a receipt.
-- Provider references are for server-side retrieval and never sent to browsers.
create function public.soldkicks_auction_buyer_receipt_evidence(p_order uuid,p_buyer uuid)
returns jsonb language sql stable security definer set search_path='' as $receipt$
  select jsonb_build_object('roundId',h.round_id,'claimKey',h.claim_key,'intentId',h.intent_id,
    'sellerAccount',h.seller_account,'grossCents',h.amount_cents,'feeCents',h.fee_cents)
  from soldkicks_auction_direct.canonical_orders m
  join soldkicks_auction_direct.terminal_handoffs h on h.round_id=m.round_id and h.intent_id=m.intent_id
  join public.orders o on o.id=m.order_id and o.buyer_id=h.buyer_id and o.seller_id=h.seller_id
  where o.id=p_order and h.buyer_id=p_buyer and h.action='paid_order'
    and o.payment_livemode is true and o.is_official is false and o.is_dropship is false
    and o.status in ('paid','awaiting_shipment','shipped','delivered')
    and o.stripe_session_id is null and o.stripe_payment_intent_id=h.intent_id
    and row(o.amount_cents,o.fee_cents,o.stripe_account_id)=(h.amount_cents,h.fee_cents,h.seller_account)
$receipt$;
revoke all on function public.soldkicks_auction_buyer_receipt_evidence(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_buyer_receipt_evidence(uuid,uuid) to service_role;
commit;
