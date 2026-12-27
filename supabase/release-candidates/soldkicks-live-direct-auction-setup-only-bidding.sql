-- REVIEW-ONLY candidate. Do NOT apply to production without the release gates.
-- Direct-pilot setup-only bidding: a verified account with a ready saved
-- payment method (buyer_setup_consent state='ready') plus accepted shipping
-- may bid with NO entry reservation and NO $10 authorization hold. Only the
-- winner is charged, by the unchanged settlement path
-- (processMappedAuctionTick / processDueAuctionRound). Non-winners are never
-- authorized.
--
-- Install order: after due-round, writer, pipeline, buyer-setup,
-- buyer-shipping, entry-hold-recovery and paid-pilot-admission candidates
-- (this file is based on the paid-pilot-admission definitions of
-- reserve_entry/write_verified_bid, the due-round acquire_due_round and the
-- pipeline read_exact_claim). Legacy entry-hold cleanup
-- (list_entry_hold_cleanup / finish_entry_hold_cleanup and the auction-worker
-- cleanup lane) is intentionally left installed for any legacy holds.
--
-- Preview/Sandbox lane note: the soldkicks_auction_preview_* bid functions
-- (preview_write_verified_bid etc.) are kernel clones installed in the
-- Sandbox project outside these candidates, so they are NOT redefined here.
-- The same setup-only change must be made in that Sandbox install before
-- preview bidding works without reserve_entry/record_released_entry; until
-- then preview bids fail closed at write_verified_bid.
begin;

-- Drain guard: refuse to install while any round is open/claimed or any
-- entry attempt is unfinished (bound hold without completed cleanup and
-- without released-entry evidence, or an attempt on a live round with no
-- evidence at all). Legacy holds must finish through the existing cleanup
-- lane first; this candidate never cancels or releases a hold itself.
do $drain$
begin
  if exists(select 1 from soldkicks_auction_direct.due_rounds
      where state in ('open','claimed')) then
    raise exception 'Setup-only bidding: open/claimed direct rounds must drain first';
  end if;
  if exists(select 1 from soldkicks_auction_direct.entry_attempts a
      where a.hold_intent_id is not null and a.cleanup_completed_at is null
        and not exists(select 1 from soldkicks_auction_direct.entry_evidence e
          where e.round_id=a.round_id and e.buyer_id=a.buyer_id
            and e.intent_id=a.hold_intent_id)) then
    raise exception 'Setup-only bidding: unfinished entry-hold attempts must finish cleanup first';
  end if;
end;
$drain$;

-- Close entry-reserve creation. The signature and grants are preserved so
-- stale callers fail closed with 'unavailable' instead of erroring, but no
-- new entry_attempts row (and therefore no new hold) can be created.
-- bind_entry_hold_intent / record_released_entry are left unchanged for
-- legacy evidence completion; with reserve closed and the drain above they
-- are unreachable for new bids.
create or replace function public.soldkicks_auction_reserve_entry(
  p_round uuid,p_buyer uuid,p_consent uuid,p_seller_account text,p_customer text,p_method text
) returns jsonb language sql security definer set search_path='' as $reserve$
  select jsonb_build_object('outcome','unavailable')
$reserve$;

-- accepted_bids no longer requires released-entry evidence. Drop the FK to
-- entry_evidence (looked up by target, not by assumed constraint name). No
-- replacement FK to buyer_setup_consent is added: historical accepted bids
-- predate setup-only rows, and the writer below enforces the ready-consent
-- + shipping proof for every new bid instead.
do $fk$
declare c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid=con.conrelid
    join pg_namespace ns on ns.oid=rel.relnamespace
    join pg_class ref on ref.oid=con.confrelid
    join pg_namespace refns on refns.oid=ref.relnamespace
    where con.contype='f' and ns.nspname='soldkicks_auction_direct'
      and rel.relname='accepted_bids' and refns.nspname='soldkicks_auction_direct'
      and ref.relname='entry_evidence'
  loop
    execute format('alter table soldkicks_auction_direct.accepted_bids drop constraint %I',c.conname);
  end loop;
end;
$fk$;

-- Setup-only bid writer. Based on the paid-pilot-admission
-- write_verified_bid with the entry_attempts/entry_evidence requirement
-- replaced by an unconditional ready buyer_setup_consent + shipping check
-- (previously that check only ran for open-enrollment rounds, with the $10
-- hold evidence as the gate for invited-buyer rounds). The accepted bid
-- records the setup consent id, which settlement already keys on.
create or replace function public.soldkicks_auction_write_verified_bid(
  p_round uuid,p_buyer uuid,p_bid uuid,p_amount integer
) returns jsonb language plpgsql security definer set search_path='' as $bid$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  s soldkicks_auction_direct.buyer_setup_consent%rowtype;
  b soldkicks_auction_direct.accepted_bids%rowtype;
  t timestamptz;
  high integer;
begin
  if p_buyer is null or p_bid is null or p_amount is null or p_amount not between 50 and 1000000 then
    return jsonb_build_object('outcome','unavailable');
  end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round for update;
  t:=clock_timestamp();
  if not found or p_buyer=r.seller_id then return jsonb_build_object('outcome','unavailable'); end if;
  select * into b from soldkicks_auction_direct.accepted_bids where bid_id=p_bid;
  if found then
    if row(b.round_id,b.buyer_id,b.amount_cents) is distinct from row(p_round,p_buyer,p_amount) then
      return jsonb_build_object('outcome','conflict');
    end if;
    return jsonb_build_object('outcome','accepted','bidId',b.bid_id,'amountCents',b.amount_cents);
  end if;
  if r.state<>'open' or t<r.opened_at or t>=r.closes_at then return jsonb_build_object('outcome','unavailable'); end if;
  -- Verified account + saved payment method + shipping/consent, no hold:
  -- the exact ready setup consent for this round/room/seller account, with
  -- pilot admission, roster membership and accepted shipping all rechecked
  -- under the round lock.
  select setup.* into s
    from soldkicks_auction_direct.host_preparations p
    join soldkicks_auction_direct.buyer_setup_consent setup
      on setup.round_id=p.round_id and setup.room_id=p.room_id
      and setup.account_id=p.seller_account and setup.buyer_id=p_buyer
      and setup.state='ready' and setup.customer_id is not null
      and setup.payment_method_id is not null and setup.verified_at is not null
    where p.round_id=r.round_id and p.state='published' and p.room_id=r.room_id
      and p.seller_id=r.seller_id and p.seller_account=r.seller_account
      and soldkicks_auction_direct.lock_pilot_admission(r.seller_id,r.seller_account)
      and soldkicks_auction_direct.pilot_confirmed_actor(p_buyer)
      and soldkicks_auction_direct.pilot_roster_member(p.room_id,p.seller_id,p.seller_account,p.buyer_a,p.buyer_b,p_buyer)
      and public.soldkicks_auction_has_buyer_shipping(p.room_id,p.round_id,p_buyer,setup.consent_id);
  if not found then return jsonb_build_object('outcome','verification_required'); end if;
  select max(amount_cents) into high from soldkicks_auction_direct.accepted_bids where round_id=p_round;
  if p_amount<coalesce(high+r.increment_cents,r.opening_cents) then
    return jsonb_build_object('outcome','not_a_raise');
  end if;
  insert into soldkicks_auction_direct.accepted_bids(bid_id,round_id,buyer_id,consent_id,amount_cents)
    values(p_bid,p_round,p_buyer,s.consent_id,p_amount);
  return jsonb_build_object('outcome','accepted','bidId',p_bid,'amountCents',p_amount);
exception when unique_violation then return jsonb_build_object('outcome','conflict');
end;
$bid$;

-- Winner claim acquisition without entry evidence. Based on the due-round
-- acquire_due_round; the winner's proof is now the ready setup consent that
-- the bid writer recorded (exact consent, seller account, saved method,
-- verified before the bid was accepted).
create or replace function public.soldkicks_auction_acquire_due_round(p_round uuid)
returns jsonb language plpgsql security definer set search_path='' as $claim$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  b soldkicks_auction_direct.accepted_bids%rowtype;
  s soldkicks_auction_direct.buyer_setup_consent%rowtype;
  c soldkicks_auction_direct.claims%rowtype;
begin
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round for update;
  if not found or r.state='canceled' then return jsonb_build_object('outcome','unavailable'); end if;
  if r.state='no_bid' then return jsonb_build_object('outcome','no_bid'); end if;
  if r.state='open' then
    if clock_timestamp()<r.closes_at then return jsonb_build_object('outcome','not_due'); end if;
    select * into b from soldkicks_auction_direct.accepted_bids where round_id=r.round_id
      order by amount_cents desc limit 1;
    if not found then
      update soldkicks_auction_direct.due_rounds set state='no_bid' where round_id=r.round_id;
      return jsonb_build_object('outcome','no_bid');
    end if;
    select * into s from soldkicks_auction_direct.buyer_setup_consent
      where round_id=r.round_id and room_id=r.room_id and buyer_id=b.buyer_id
        and consent_id=b.consent_id and account_id=r.seller_account and state='ready';
    if not found or b.buyer_id=r.seller_id or b.accepted_at<r.opened_at or b.accepted_at>=r.closes_at or
      s.customer_id is null or s.payment_method_id is null or
      s.verified_at is null or s.verified_at>b.accepted_at then
      return jsonb_build_object('outcome','manual_review');
    end if;
    insert into soldkicks_auction_direct.claims(round_id,bid_id,claim_key,consent_id,buyer_id,seller_id,seller_account,amount_cents)
      values(r.round_id,b.bid_id,gen_random_uuid(),b.consent_id,b.buyer_id,r.seller_id,r.seller_account,b.amount_cents)
      returning * into c;
    update soldkicks_auction_direct.due_rounds set state='claimed' where round_id=r.round_id;
    return jsonb_build_object('outcome','claimed','roundId',c.round_id,'claimKey',c.claim_key);
  end if;
  select * into c from soldkicks_auction_direct.claims where round_id=r.round_id and seller_id=r.seller_id
    and seller_account=r.seller_account;
  if not found then return jsonb_build_object('outcome','manual_review'); end if;
  -- Never replay a charge instruction merely because the timer fires again.
  return jsonb_build_object('outcome','existing_claim','roundId',c.round_id,'claimKey',c.claim_key,'state',c.state);
exception when unique_violation then
  return jsonb_build_object('outcome','manual_review');
end;
$claim$;

-- Frozen-claim read for settlement: customer/payment method now come from
-- the winner's ready setup consent instead of entry_attempts/entry_evidence.
-- Based on the pipeline read_exact_claim; output shape is unchanged so the
-- timer worker and settlement store need no changes.
create or replace function public.soldkicks_auction_read_exact_claim(p_round uuid,p_claim uuid)
returns jsonb language sql stable security definer set search_path='' as $read$
  select jsonb_build_object('roundId',c.round_id,'claimKey',c.claim_key,
    'bidId',c.bid_id,'consentId',c.consent_id,'buyerId',c.buyer_id,'sellerId',c.seller_id,
    'sellerAccount',c.seller_account,'customerId',s.customer_id,'paymentMethodId',s.payment_method_id,
    'amountCents',c.amount_cents,'feeCents',c.fee_cents,'intentId',c.stripe_intent,'state',c.state)
  from soldkicks_auction_direct.claims c
  join soldkicks_auction_direct.due_rounds r on r.round_id=c.round_id
    and r.state in ('claimed','paid_terminal','zero_capture_terminal')
    and r.seller_id=c.seller_id and r.seller_account=c.seller_account
  join soldkicks_auction_direct.accepted_bids b on b.round_id=c.round_id
    and b.bid_id=c.bid_id and b.buyer_id=c.buyer_id and b.consent_id=c.consent_id and b.amount_cents=c.amount_cents
  join soldkicks_auction_direct.buyer_setup_consent s on s.round_id=c.round_id
    and s.room_id=r.room_id and s.buyer_id=c.buyer_id and s.consent_id=c.consent_id
    and s.account_id=c.seller_account and s.state='ready'
    and s.customer_id is not null and s.payment_method_id is not null
  where c.round_id=p_round and c.claim_key=p_claim
$read$;

revoke all on function public.soldkicks_auction_reserve_entry(uuid,uuid,uuid,text,text,text),
  public.soldkicks_auction_write_verified_bid(uuid,uuid,uuid,int),
  public.soldkicks_auction_acquire_due_round(uuid),
  public.soldkicks_auction_read_exact_claim(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_reserve_entry(uuid,uuid,uuid,text,text,text),
  public.soldkicks_auction_write_verified_bid(uuid,uuid,uuid,int),
  public.soldkicks_auction_acquire_due_round(uuid),
  public.soldkicks_auction_read_exact_claim(uuid,uuid) to service_role;
commit;
