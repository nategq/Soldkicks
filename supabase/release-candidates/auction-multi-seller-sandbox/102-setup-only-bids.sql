-- Sandbox only. Keep old reservations and evidence available to reconcile.
alter table soldkicks_auction_multi_test.buyer_setup_consent
 add constraint sandbox_setup_consent_bid_identity unique(round_id,buyer_id,consent_id);
alter table soldkicks_auction_multi_test.accepted_bids
 drop constraint accepted_bids_round_id_buyer_id_consent_id_fkey,
 add constraint sandbox_bid_setup_consent foreign key(round_id,buyer_id,consent_id)
   references soldkicks_auction_multi_test.buyer_setup_consent(round_id,buyer_id,consent_id);

create or replace function public.soldkicks_auction_multi_test_write_verified_bid(
  p_round uuid,p_buyer uuid,p_bid uuid,p_amount integer
) returns jsonb language plpgsql security definer set search_path='' as $bid$
declare r soldkicks_auction_multi_test.due_rounds%rowtype;
  c soldkicks_auction_multi_test.buyer_setup_consent%rowtype;
  b soldkicks_auction_multi_test.accepted_bids%rowtype;
  t timestamptz;
  high integer;
begin
  if p_buyer is null or p_bid is null or p_amount is null or p_amount not between 50 and 1000000 then
    return jsonb_build_object('outcome','unavailable');
  end if;
  select * into r from soldkicks_auction_multi_test.due_rounds where round_id=p_round for update;
  t:=clock_timestamp();
  if not found or p_buyer=r.seller_id then return jsonb_build_object('outcome','unavailable'); end if;
  select * into b from soldkicks_auction_multi_test.accepted_bids where bid_id=p_bid;
  if found then
    if row(b.round_id,b.buyer_id,b.amount_cents) is distinct from row(p_round,p_buyer,p_amount) then
      return jsonb_build_object('outcome','conflict');
    end if;
    return jsonb_build_object('outcome','accepted','bidId',b.bid_id,'amountCents',b.amount_cents);
  end if;
  if r.state<>'open' or t<r.opened_at or t>=r.closes_at then return jsonb_build_object('outcome','unavailable'); end if;
  select * into c from soldkicks_auction_multi_test.buyer_setup_consent
    where round_id=p_round and room_id=r.room_id and buyer_id=p_buyer and account_id=r.seller_account
      and state='ready' and verified_at<=t and setup_intent_id is not null and payment_method_id is not null;
  if not found or not public.soldkicks_auction_multi_test_has_buyer_shipping(r.room_id,p_round,p_buyer,c.consent_id)
    then return jsonb_build_object('outcome','verification_required'); end if;
  select max(amount_cents) into high from soldkicks_auction_multi_test.accepted_bids where round_id=p_round;
  if p_amount<coalesce(high+r.increment_cents,r.opening_cents) then
    return jsonb_build_object('outcome','not_a_raise');
  end if;
  insert into soldkicks_auction_multi_test.accepted_bids(bid_id,round_id,buyer_id,consent_id,amount_cents)
    values(p_bid,p_round,p_buyer,c.consent_id,p_amount);
  return jsonb_build_object('outcome','accepted','bidId',p_bid,'amountCents',p_amount);
exception when unique_violation then return jsonb_build_object('outcome','conflict');
end;
$bid$;

create or replace function public.soldkicks_auction_multi_test_acquire_due_round(p_round uuid)
returns jsonb language plpgsql security definer set search_path='' as $claim$
declare r soldkicks_auction_multi_test.due_rounds%rowtype;
  b soldkicks_auction_multi_test.accepted_bids%rowtype;
  setup soldkicks_auction_multi_test.buyer_setup_consent%rowtype;
  c soldkicks_auction_multi_test.claims%rowtype;
begin
  select * into r from soldkicks_auction_multi_test.due_rounds where round_id=p_round for update;
  if not found or r.state='canceled' then return jsonb_build_object('outcome','unavailable'); end if;
  if r.state='no_bid' then return jsonb_build_object('outcome','no_bid'); end if;
  if r.state='open' then
    if clock_timestamp()<r.closes_at then return jsonb_build_object('outcome','not_due'); end if;
    select * into b from soldkicks_auction_multi_test.accepted_bids where round_id=r.round_id
      order by amount_cents desc limit 1;
    if not found then
      update soldkicks_auction_multi_test.due_rounds set state='no_bid' where round_id=r.round_id;
      return jsonb_build_object('outcome','no_bid');
    end if;
    select * into setup from soldkicks_auction_multi_test.buyer_setup_consent
      where round_id=r.round_id and room_id=r.room_id and buyer_id=b.buyer_id
        and consent_id=b.consent_id and account_id=r.seller_account and state='ready'
        and verified_at<=b.accepted_at and setup_intent_id is not null and payment_method_id is not null;
    if not found or b.buyer_id=r.seller_id or b.accepted_at<r.opened_at or b.accepted_at>=r.closes_at or
      not public.soldkicks_auction_multi_test_has_buyer_shipping(r.room_id,r.round_id,b.buyer_id,b.consent_id) then
      return jsonb_build_object('outcome','manual_review');
    end if;
    insert into soldkicks_auction_multi_test.claims(round_id,bid_id,claim_key,consent_id,buyer_id,seller_id,seller_account,amount_cents)
      values(r.round_id,b.bid_id,gen_random_uuid(),b.consent_id,b.buyer_id,r.seller_id,r.seller_account,b.amount_cents)
      returning * into c;
    update soldkicks_auction_multi_test.due_rounds set state='claimed' where round_id=r.round_id;
    return jsonb_build_object('outcome','claimed','roundId',c.round_id,'claimKey',c.claim_key);
  end if;
  select * into c from soldkicks_auction_multi_test.claims where round_id=r.round_id and seller_id=r.seller_id
    and seller_account=r.seller_account;
  if not found then return jsonb_build_object('outcome','manual_review'); end if;
  -- Never replay a charge instruction merely because the timer fires again.
  return jsonb_build_object('outcome','existing_claim','roundId',c.round_id,'claimKey',c.claim_key,'state',c.state);
exception when unique_violation then
  -- Roll back the new claim/round change as one unit on any conflicting mapping.
  return jsonb_build_object('outcome','manual_review');
end;
$claim$;

create or replace function public.soldkicks_auction_multi_test_read_exact_claim(p_round uuid,p_claim uuid)
returns jsonb language sql stable security definer set search_path='' as $read$
  select jsonb_build_object('roundId',c.round_id,'claimKey',c.claim_key,
    'bidId',c.bid_id,'consentId',c.consent_id,'buyerId',c.buyer_id,'sellerId',c.seller_id,
    'sellerAccount',c.seller_account,'customerId',setup.customer_id,'paymentMethodId',setup.payment_method_id,
    'amountCents',c.amount_cents,'feeCents',c.fee_cents,'intentId',c.stripe_intent,'state',c.state)
  from soldkicks_auction_multi_test.claims c
  -- A signed delivery may be replayed after the exact room slot was closed.
  -- Worker discovery/acquisition still excludes terminal states.
  join soldkicks_auction_multi_test.due_rounds r on r.round_id=c.round_id
    and r.state in ('claimed','paid_terminal','zero_capture_terminal')
    and r.seller_id=c.seller_id and r.seller_account=c.seller_account
  join soldkicks_auction_multi_test.accepted_bids b on b.round_id=c.round_id
    and b.bid_id=c.bid_id and b.buyer_id=c.buyer_id and b.consent_id=c.consent_id and b.amount_cents=c.amount_cents
  join soldkicks_auction_multi_test.buyer_setup_consent setup on setup.round_id=b.round_id
    and setup.room_id=r.room_id and setup.buyer_id=b.buyer_id and setup.consent_id=b.consent_id
    and setup.account_id=c.seller_account and setup.state='ready' and setup.verified_at<=b.accepted_at
  where c.round_id=p_round and c.claim_key=p_claim
$read$;
