-- Isolated Sandbox only, after storefront-order-outbox. No public/app grants.
-- Invoke in a separate worker transaction, not inside signed webhook receipt:
-- the writer takes the canonical listings lock before the private scope lock.
begin;
do $install$
begin
  if current_setting('soldkicks.ordinary_storefront_order_install_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-order-writer-v1'
    or to_regclass('soldkicks_ordinary_auction_review.storefront_bridge_scope') is null
  then raise exception 'Ordinary storefront Sandbox order writer installation denied'; end if;
end;
$install$;
-- A transaction-bound capability, never a caller-controlled session GUC.
-- Only the scoped executor (grants in its separate candidate) issues it;
-- the legacy-fence trigger proves the canonical row against it. Order and
-- proof commit/rollback together. A later transaction cannot reuse proof.
create table soldkicks_ordinary_auction_review.storefront_order_write_proofs (
  order_id uuid primary key references soldkicks_ordinary_auction_review.storefront_order_outbox(order_id),
  transaction_id xid8 not null,
  backend_pid integer not null,
  issuer name not null check (issuer='sk_sb_storefront_order_exec'),
  issued_at timestamptz not null
);
alter table soldkicks_ordinary_auction_review.storefront_order_write_proofs enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_order_write_proofs from public,anon,authenticated,service_role;
create trigger preserve_storefront_order_write_proofs before update or delete
  on soldkicks_ordinary_auction_review.storefront_order_write_proofs for each row
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger preserve_storefront_order_write_proofs_table before truncate
  on soldkicks_ordinary_auction_review.storefront_order_write_proofs for each statement
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();

create function soldkicks_ordinary_auction_review.apply_storefront_sandbox_order(
  p_listing uuid, p_claim uuid, p_origin text, p_deployment_id text, p_git_sha text
) returns uuid language plpgsql security invoker set search_path = '' as $fn$
declare
  item public.sneaker_listings%rowtype;
  snapshot record;
  prior public.orders%rowtype;
  written uuid;
  moment timestamptz;
begin
  -- The existing private, owner-recorded Vercel protection evidence must be
  -- current for this immutable Preview. Keep its shared lock through commit.
  perform 1 from soldkicks_ordinary_auction_review.storefront_bridge_scope a
    where a.singleton and a.enabled and a.preview_origin=p_origin
      and a.project_id='prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx'
      and a.deployment_id=p_deployment_id and a.git_sha=p_git_sha
      and a.protection_evidence='vercel_control_plane_and_signed_out_probe'
      and a.verified_at<=clock_timestamp() and a.expires_at>clock_timestamp()
    for share;
  if not found then return null; end if;

  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found or item.listing_type is distinct from 'timed_auction'
    or item.is_official is distinct from false or item.is_dropship is distinct from false
    or item.ordinary_buy_now is distinct from false or item.moderated_at is not null
    or item.stream_id is not null or item.listing_group_id is not null
    then return null; end if;

  select o.order_id,s.seller_id,s.seller_account,c.buyer_id,c.amount_cents,c.fee_cents,
    c.bid_id,c.accepted_at,s.opens_at,s.closes_at,d.canonical_bid_id,i.ship_to,i.provider_intent
    into snapshot
    from soldkicks_ordinary_auction_review.scopes s
    join soldkicks_ordinary_auction_review.claims a
      on a.lane=s.lane and a.scope_id=s.scope_id
    join soldkicks_ordinary_auction_review.consents c
      on c.lane=a.lane and c.scope_id=a.scope_id and c.bid_id=a.winning_bid_id
    join soldkicks_ordinary_auction_review.storefront_dispatch_evidence d on d.claim_id=a.claim_id
    join soldkicks_ordinary_auction_review.storefront_prepared_intents i on i.claim_id=a.claim_id
    join soldkicks_ordinary_auction_review.storefront_capture_evidence e on e.claim_id=a.claim_id
    join soldkicks_ordinary_auction_review.storefront_order_outbox o on o.claim_id=a.claim_id and o.listing_id=s.listing_id
    join soldkicks_ordinary_auction_review.storefront_lane_owners owner
      on owner.listing_id=s.listing_id and owner.seller_id=s.seller_id and owner.lane='ordinary_storefront_sandbox'
    where s.lane='ordinary_storefront' and s.scope_id=p_listing and s.listing_id=p_listing and not s.livemode
      and a.claim_id=p_claim and s.seller_id=item.seller_id and a.finalized_at>=s.closes_at and a.finalized_at<=clock_timestamp()
    for update of s;

  if not found or snapshot.buyer_id = snapshot.seller_id
    or snapshot.fee_cents <> ((snapshot.amount_cents*7+50)/100)
    or item.high_bidder_id is distinct from snapshot.buyer_id
    or item.high_bid_cents is distinct from snapshot.amount_cents
    or item.storefront_starts_at is distinct from snapshot.opens_at or item.ends_at is distinct from snapshot.closes_at
    or not soldkicks_ordinary_auction_review.storefront_shipping_valid(snapshot.ship_to)
    or exists(select 1 from soldkicks_ordinary_auction_review.winner_holds where claim_id=p_claim)
    or exists(select 1 from public.storefront_preview_settlements where listing_id=p_listing)
    or exists(select 1 from public.sneaker_listings where storefront_relisted_from=p_listing)
    then return null; end if;

  if soldkicks_ordinary_auction_review.resolve_storefront_bid_reference(
      p_listing,snapshot.bid_id,snapshot.buyer_id,snapshot.amount_cents,snapshot.accepted_at
    ) is distinct from snapshot.canonical_bid_id::text then return null; end if;

  -- The original ID is the only acceptable replay; never adopt a conflicting
  -- checkout, even if an old row happens to reference the same seller.
  select * into prior from public.orders where id=snapshot.order_id;
  if found then
    return case when item.status in ('active','sold')
      and prior.listing_id=p_listing and prior.seller_id=snapshot.seller_id and prior.buyer_id=snapshot.buyer_id
      and prior.amount_cents=snapshot.amount_cents and prior.fee_cents=snapshot.fee_cents
      and prior.stripe_account_id=snapshot.seller_account
      and prior.stripe_payment_intent_id=snapshot.provider_intent and prior.stripe_session_id is null
      and prior.payment_livemode is false and prior.is_official is false and prior.is_dropship is false
      and prior.shipping=snapshot.ship_to and prior.status in ('awaiting_shipment','shipped','delivered')
      then prior.id else null end;
  end if;
  if item.status is distinct from 'active'
    or snapshot.canonical_bid_id is distinct from (
      select b.id from public.bids b where b.listing_id=p_listing
        and b.bidder_id=item.high_bidder_id and b.amount_cents=item.high_bid_cents order by b.id desc limit 1
    )
    or exists(select 1 from public.orders where listing_id=p_listing or stripe_payment_intent_id=snapshot.provider_intent)
    then return null; end if;

  moment:=clock_timestamp();
  if current_user='sk_sb_storefront_order_exec' then
    insert into soldkicks_ordinary_auction_review.storefront_order_write_proofs
      (order_id,transaction_id,backend_pid,issuer,issued_at)
    values(snapshot.order_id,pg_current_xact_id(),pg_backend_pid(),current_user,moment);
  end if;
  insert into public.orders(id,listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
    checkout_expires_at,status,shipping,checkout_buyer_name,payment_livemode,is_official,is_dropship,
    stripe_payment_intent_id,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
  values(snapshot.order_id,p_listing,snapshot.buyer_id,snapshot.seller_id,snapshot.amount_cents,
    snapshot.fee_cents,snapshot.seller_account,moment,'awaiting_shipment',snapshot.ship_to,
    snapshot.ship_to->>'name',false,false,false,snapshot.provider_intent,
    concat_ws(' ',item.brand,item.model_name),item.us_size,item.size_system,item.photo_urls[1])
  returning id into written;
  -- Keep the canonical timed listing closed by ends_at. Its existing guard
  -- forbids a status transition and its relist path already denies paid orders.
  return written;
exception when unique_violation then
  -- The block rolls back the insert on a routing or ID collision.
  return null;
end;
$fn$;
revoke all on function soldkicks_ordinary_auction_review.apply_storefront_sandbox_order(uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;
commit;
