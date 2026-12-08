-- Dormant candidate: apply only AFTER the private due-round tables in an isolated fixture.
-- No public API callers. Only an authenticated server adapter with verified provider
-- provenance may present consent, seller-scoped card context and terminal hold proof.
begin;

create table soldkicks_auction_direct.entry_attempts (
  round_id uuid not null references soldkicks_auction_direct.due_rounds(round_id),
  buyer_id uuid not null,
  consent_id uuid not null unique,
  seller_account text not null,
  stripe_customer text not null check(stripe_customer~'^cus_[A-Za-z0-9]{4,120}$'),
  stripe_method text not null check(stripe_method~'^pm_[A-Za-z0-9]{4,120}$'),
  attempt_key uuid not null unique default gen_random_uuid(),
  started_at timestamptz not null,
  replay_until timestamptz not null,
  primary key(round_id,buyer_id),
  check(replay_until>started_at)
);
alter table soldkicks_auction_direct.entry_attempts enable row level security;
revoke all on soldkicks_auction_direct.entry_attempts from public,anon,authenticated,service_role;

create function public.soldkicks_auction_reserve_entry(
  p_round uuid,p_buyer uuid,p_consent uuid,p_seller_account text,p_customer text,p_method text
) returns jsonb language plpgsql security definer set search_path='' as $reserve$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  a soldkicks_auction_direct.entry_attempts%rowtype;
  t timestamptz;
begin
  if p_round is null or p_buyer is null or p_consent is null or p_seller_account is null or
     p_customer is null or p_customer!~'^cus_[A-Za-z0-9]{4,120}$' or
     p_method is null or p_method!~'^pm_[A-Za-z0-9]{4,120}$' then
    return jsonb_build_object('outcome','unavailable');
  end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round for update;
  t:=clock_timestamp();
  if not found or r.state<>'open' or t<r.opened_at or t>=r.closes_at
     or p_buyer=r.seller_id or p_seller_account<>r.seller_account then
    return jsonb_build_object('outcome','unavailable');
  end if;
  select * into a from soldkicks_auction_direct.entry_attempts where round_id=p_round and buyer_id=p_buyer;
  if found then
    if row(a.consent_id,a.seller_account,a.stripe_customer,a.stripe_method)
       is distinct from row(p_consent,p_seller_account,p_customer,p_method) then
      return jsonb_build_object('outcome','conflict');
    end if;
    if exists(select 1 from soldkicks_auction_direct.entry_evidence where round_id=p_round and buyer_id=p_buyer) then
      return jsonb_build_object('outcome','released');
    end if;
    if t>=a.replay_until then return jsonb_build_object('outcome','manual_review'); end if;
  else
    insert into soldkicks_auction_direct.entry_attempts(round_id,buyer_id,consent_id,seller_account,
      stripe_customer,stripe_method,started_at,replay_until)
      values(p_round,p_buyer,p_consent,p_seller_account,p_customer,p_method,t,least(t+interval '12 hours',r.closes_at))
      returning * into a;
  end if;
  return jsonb_build_object('outcome','reserved','attemptKey',a.attempt_key,'replayUntil',a.replay_until);
exception when unique_violation then return jsonb_build_object('outcome','conflict');
end;
$reserve$;

-- Receipt gate only: the adapter needs to independently fetch the canceled
-- uncaptured Intent from the reserved account and verify timestamp, customer,
-- card, authorization amount and hold-release outcome. This RPC is not a
-- Stripe signature verifier and must never consume client-supplied evidence.
create function public.soldkicks_auction_record_released_entry(
  p_round uuid,p_buyer uuid,p_attempt uuid,p_seller_account text,p_customer text,p_method text,
  p_intent text,p_status text,p_currency text,p_authorized int,p_released int,p_captured int,
  p_live boolean,p_checked_at timestamptz
) returns jsonb language plpgsql security definer set search_path='' as $receipt$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  a soldkicks_auction_direct.entry_attempts%rowtype;
  e soldkicks_auction_direct.entry_evidence%rowtype;
  t timestamptz;
begin
  if p_attempt is null or p_intent is null or p_intent!~'^pi_[A-Za-z0-9]{4,120}$' or
     row(p_status,p_currency,p_authorized,p_released,p_captured,p_live)
        is distinct from row('canceled'::text,'usd'::text,1000,1000,0,true)
     or p_checked_at is null or not isfinite(p_checked_at) then return jsonb_build_object('outcome','invalid_proof'); end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round for update;
  t:=clock_timestamp();
  if not found then return jsonb_build_object('outcome','unavailable'); end if;
  select * into a from soldkicks_auction_direct.entry_attempts where round_id=p_round and buyer_id=p_buyer;
  if not found or row(a.attempt_key,a.seller_account,a.stripe_customer,a.stripe_method)
     is distinct from row(p_attempt,p_seller_account,p_customer,p_method) or
     p_checked_at<a.started_at or p_checked_at>t then return jsonb_build_object('outcome','invalid_proof'); end if;
  select * into e from soldkicks_auction_direct.entry_evidence where round_id=p_round and buyer_id=p_buyer;
  if found then
    if e.intent_id=p_intent and e.consent_id=a.consent_id then return jsonb_build_object('outcome','released'); end if;
    return jsonb_build_object('outcome','conflict');
  end if;
  if r.state<>'open' or t<r.opened_at or t>=r.closes_at then return jsonb_build_object('outcome','unavailable'); end if;
  insert into soldkicks_auction_direct.entry_evidence(round_id,buyer_id,consent_id,seller_account,intent_id,
    currency,authorized_cents,released_cents,captured_cents,livemode,checked_at)
    values(p_round,p_buyer,a.consent_id,a.seller_account,p_intent,'usd',1000,1000,0,true,p_checked_at);
  return jsonb_build_object('outcome','released');
exception when unique_violation then return jsonb_build_object('outcome','conflict');
end;
$receipt$;

create function public.soldkicks_auction_write_verified_bid(
  p_round uuid,p_buyer uuid,p_bid uuid,p_amount integer
) returns jsonb language plpgsql security definer set search_path='' as $bid$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  e soldkicks_auction_direct.entry_evidence%rowtype;
  a soldkicks_auction_direct.entry_attempts%rowtype;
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
  select * into a from soldkicks_auction_direct.entry_attempts where round_id=p_round and buyer_id=p_buyer;
  if not found or a.seller_account<>r.seller_account then return jsonb_build_object('outcome','verification_required'); end if;
  select * into e from soldkicks_auction_direct.entry_evidence
    where round_id=p_round and buyer_id=p_buyer and consent_id=a.consent_id and seller_account=r.seller_account;
  if not found then return jsonb_build_object('outcome','verification_required'); end if;
  select max(amount_cents) into high from soldkicks_auction_direct.accepted_bids where round_id=p_round;
  if p_amount<coalesce(high+r.increment_cents,r.opening_cents) then
    return jsonb_build_object('outcome','not_a_raise');
  end if;
  insert into soldkicks_auction_direct.accepted_bids(bid_id,round_id,buyer_id,consent_id,amount_cents)
    values(p_bid,p_round,p_buyer,a.consent_id,p_amount);
  return jsonb_build_object('outcome','accepted','bidId',p_bid,'amountCents',p_amount);
exception when unique_violation then return jsonb_build_object('outcome','conflict');
end;
$bid$;

revoke all on function public.soldkicks_auction_reserve_entry(uuid,uuid,uuid,text,text,text),
  public.soldkicks_auction_record_released_entry(uuid,uuid,uuid,text,text,text,text,text,text,int,int,int,boolean,timestamptz),
  public.soldkicks_auction_write_verified_bid(uuid,uuid,uuid,int)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_reserve_entry(uuid,uuid,uuid,text,text,text),
  public.soldkicks_auction_record_released_entry(uuid,uuid,uuid,text,text,text,text,text,text,int,int,int,boolean,timestamptz),
  public.soldkicks_auction_write_verified_bid(uuid,uuid,uuid,int) to service_role;
commit;
