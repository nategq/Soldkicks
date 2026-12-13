-- Optional protected Sandbox rehearsal role; never install in Production.
-- No LOGIN, membership, password, service-role or public permissions. An
-- independently approved dedicated worker identity is a future handoff.
begin;
do $install$
begin
  if current_setting('soldkicks.ordinary_storefront_order_worker_install_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:one-storefront-order-worker-v1'
    or to_regprocedure('soldkicks_ordinary_auction_review.apply_storefront_sandbox_order(uuid,uuid,text,text,text)') is null
    or not exists (select 1 from pg_class where oid='public.orders'::regclass and relrowsecurity)
    or not exists (select 1 from pg_class where oid='public.sneaker_listings'::regclass and relrowsecurity)
    or not exists (select 1 from pg_class where oid='public.bids'::regclass and relrowsecurity)
    or not exists (select 1 from pg_class where oid='public.storefront_preview_settlements'::regclass and relrowsecurity)
    or not exists (select 1 from pg_class where oid='public.storefront_preview_bid_consents'::regclass and relrowsecurity)
  then raise exception 'Ordinary storefront Sandbox order worker installation denied'; end if;
end;
$install$;
create role sk_sb_storefront_order_exec nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role sk_sb_storefront_order_worker nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant usage on schema soldkicks_ordinary_auction_review to sk_sb_storefront_order_exec,sk_sb_storefront_order_worker;
grant usage on schema public to sk_sb_storefront_order_exec;

-- Installed closed. The trusted operator pins one preexisting capture-backed
-- outbox and its exact protected Preview. The worker cannot bind or renew it.
create table soldkicks_ordinary_auction_review.storefront_order_worker_scope (
  singleton boolean primary key default true check (singleton),
  claim_id uuid not null references soldkicks_ordinary_auction_review.storefront_order_outbox(claim_id),
  preview_origin text not null check (preview_origin ~ '^https://soldkicks-[a-z0-9-]+-extra-a4a9[.]vercel[.]app$'),
  deployment_id text not null check (deployment_id ~ '^dpl_[A-Za-z0-9]{16,100}$'),
  git_sha text not null check (git_sha ~ '^[a-f0-9]{40}$'),
  begins_at timestamptz not null,
  expires_at timestamptz not null check (expires_at > begins_at and expires_at <= begins_at+interval '1 hour')
);
alter table soldkicks_ordinary_auction_review.storefront_order_worker_scope enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_order_worker_scope
  from public,anon,authenticated,service_role,sk_sb_storefront_order_worker;
grant select on soldkicks_ordinary_auction_review.storefront_order_worker_scope to sk_sb_storefront_order_exec;
create policy storefront_worker_own_scope on soldkicks_ordinary_auction_review.storefront_order_worker_scope
  for select to sk_sb_storefront_order_exec using (singleton and begins_at<=statement_timestamp() and expires_at>statement_timestamp());

-- RLS helper paths are non-recursive: worker scope => outbox => listing.
grant select on soldkicks_ordinary_auction_review.storefront_order_outbox to sk_sb_storefront_order_exec;
create policy storefront_executor_outbox on soldkicks_ordinary_auction_review.storefront_order_outbox
  for select to sk_sb_storefront_order_exec
  using (claim_id in (select claim_id from soldkicks_ordinary_auction_review.storefront_order_worker_scope));

grant select on soldkicks_ordinary_auction_review.storefront_bridge_scope to sk_sb_storefront_order_exec;
grant update(enabled) on soldkicks_ordinary_auction_review.storefront_bridge_scope to sk_sb_storefront_order_exec;
create policy storefront_executor_bridge on soldkicks_ordinary_auction_review.storefront_bridge_scope
  for select to sk_sb_storefront_order_exec using (
    exists(select 1 from soldkicks_ordinary_auction_review.storefront_order_worker_scope s
      where s.preview_origin=storefront_bridge_scope.preview_origin and s.deployment_id=storefront_bridge_scope.deployment_id
        and s.git_sha=storefront_bridge_scope.git_sha));
create policy storefront_executor_bridge_lock on soldkicks_ordinary_auction_review.storefront_bridge_scope
  for update to sk_sb_storefront_order_exec using (
    exists(select 1 from soldkicks_ordinary_auction_review.storefront_order_worker_scope s
      where s.preview_origin=storefront_bridge_scope.preview_origin and s.deployment_id=storefront_bridge_scope.deployment_id
        and s.git_sha=storefront_bridge_scope.git_sha))
  with check (false);

grant select on soldkicks_ordinary_auction_review.scopes, soldkicks_ordinary_auction_review.claims,
  soldkicks_ordinary_auction_review.consents, soldkicks_ordinary_auction_review.storefront_dispatch_evidence,
  soldkicks_ordinary_auction_review.storefront_prepared_intents, soldkicks_ordinary_auction_review.storefront_capture_evidence,
  soldkicks_ordinary_auction_review.storefront_lane_owners, soldkicks_ordinary_auction_review.winner_holds,
  soldkicks_ordinary_auction_review.storefront_bid_projection to sk_sb_storefront_order_exec;
grant update(livemode) on soldkicks_ordinary_auction_review.scopes to sk_sb_storefront_order_exec;
create policy storefront_executor_scopes on soldkicks_ordinary_auction_review.scopes
  for select to sk_sb_storefront_order_exec using (
    lane='ordinary_storefront' and not livemode
    and scope_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_scopes_lock on soldkicks_ordinary_auction_review.scopes
  for update to sk_sb_storefront_order_exec using (
    lane='ordinary_storefront' and not livemode
    and scope_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox)) with check(false);
create policy storefront_executor_claims on soldkicks_ordinary_auction_review.claims
  for select to sk_sb_storefront_order_exec using (
    claim_id in (select claim_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_consents on soldkicks_ordinary_auction_review.consents
  for select to sk_sb_storefront_order_exec using (
    exists(select 1 from soldkicks_ordinary_auction_review.claims a
      where a.lane=consents.lane and a.scope_id=consents.scope_id and a.winning_bid_id=consents.bid_id));
create policy storefront_executor_dispatch on soldkicks_ordinary_auction_review.storefront_dispatch_evidence
  for select to sk_sb_storefront_order_exec using (
    claim_id in (select claim_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_prepared on soldkicks_ordinary_auction_review.storefront_prepared_intents
  for select to sk_sb_storefront_order_exec using (
    claim_id in (select claim_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_capture on soldkicks_ordinary_auction_review.storefront_capture_evidence
  for select to sk_sb_storefront_order_exec using (
    claim_id in (select claim_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_owner on soldkicks_ordinary_auction_review.storefront_lane_owners
  for select to sk_sb_storefront_order_exec using (
    listing_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_holds on soldkicks_ordinary_auction_review.winner_holds
  for select to sk_sb_storefront_order_exec using (
    claim_id in (select claim_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_bid_projection on soldkicks_ordinary_auction_review.storefront_bid_projection
  for select to sk_sb_storefront_order_exec using (
    listing_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox));

grant select on public.sneaker_listings, public.bids, public.orders,
  public.storefront_preview_settlements,public.storefront_preview_bid_consents to sk_sb_storefront_order_exec;
grant update(status) on public.sneaker_listings to sk_sb_storefront_order_exec;
grant update(amount_cents) on public.bids to sk_sb_storefront_order_exec;
grant insert(id,listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at,
  status,shipping,checkout_buyer_name,payment_livemode,is_official,is_dropship,
  stripe_payment_intent_id,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
  on public.orders to sk_sb_storefront_order_exec;
create policy storefront_executor_listing on public.sneaker_listings
  for select to sk_sb_storefront_order_exec using (
    id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox)
    or storefront_relisted_from in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_listing_lock on public.sneaker_listings
  for update to sk_sb_storefront_order_exec using (
    id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox) and status in ('active','sold')
    and listing_type='timed_auction' and not is_official and not is_dropship and not ordinary_buy_now
    and stream_id is null and listing_group_id is null and moderated_at is null)
  with check (false);
create policy storefront_executor_bid on public.bids for select to sk_sb_storefront_order_exec
  using (listing_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_bid_lock on public.bids for update to sk_sb_storefront_order_exec
  using (listing_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox)) with check(false);
create policy storefront_executor_order on public.orders for select to sk_sb_storefront_order_exec using (
  listing_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox)
  or stripe_payment_intent_id in (select provider_intent from soldkicks_ordinary_auction_review.storefront_prepared_intents));
create policy storefront_executor_only_paid_fixture on public.orders for insert to sk_sb_storefront_order_exec
  with check (status='awaiting_shipment' and payment_livemode is false and not is_official and not is_dropship
    and stripe_session_id is null and fee_cents=((amount_cents*7+50)/100)
    and exists (select 1 from soldkicks_ordinary_auction_review.storefront_order_outbox o
      join soldkicks_ordinary_auction_review.storefront_prepared_intents i on i.claim_id=o.claim_id
      where o.order_id=orders.id and o.listing_id=orders.listing_id
        and i.provider_intent=orders.stripe_payment_intent_id and i.ship_to=orders.shipping));
create policy storefront_executor_legacy_settlement on public.storefront_preview_settlements
  for select to sk_sb_storefront_order_exec using (
    listing_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_executor_legacy_consent on public.storefront_preview_bid_consents
  for select to sk_sb_storefront_order_exec using (
    bid_id in (select canonical_bid_id from soldkicks_ordinary_auction_review.storefront_bid_projection));

-- Existing public browsing policies may be permissive TO PUBLIC. The
-- executor guard is restrictive so such policies cannot widen this role.
create policy storefront_worker_listing_visibility_limit on public.sneaker_listings
  as restrictive for select to sk_sb_storefront_order_exec using (
    id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox)
    or storefront_relisted_from in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_worker_bid_visibility_limit on public.bids
  as restrictive for select to sk_sb_storefront_order_exec using (
    listing_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_worker_order_visibility_limit on public.orders
  as restrictive for select to sk_sb_storefront_order_exec using (
    listing_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox)
    or stripe_payment_intent_id in (select provider_intent from soldkicks_ordinary_auction_review.storefront_prepared_intents));
create policy storefront_worker_legacy_settlement_visibility_limit on public.storefront_preview_settlements
  as restrictive for select to sk_sb_storefront_order_exec using (
    listing_id in (select listing_id from soldkicks_ordinary_auction_review.storefront_order_outbox));
create policy storefront_worker_legacy_consent_visibility_limit on public.storefront_preview_bid_consents
  as restrictive for select to sk_sb_storefront_order_exec using (
    bid_id in (select canonical_bid_id from soldkicks_ordinary_auction_review.storefront_bid_projection));

grant insert(order_id,transaction_id,backend_pid,issuer,issued_at)
  on soldkicks_ordinary_auction_review.storefront_order_write_proofs to sk_sb_storefront_order_exec;
create policy storefront_executor_order_write_proof on soldkicks_ordinary_auction_review.storefront_order_write_proofs
  for insert to sk_sb_storefront_order_exec with check (
    order_id in (select order_id from soldkicks_ordinary_auction_review.storefront_order_outbox)
    and transaction_id=pg_current_xact_id() and backend_pid=pg_backend_pid() and issuer=current_user
    and issued_at<=clock_timestamp() and issued_at>clock_timestamp()-interval '15 seconds');

grant execute on function soldkicks_ordinary_auction_review.apply_storefront_sandbox_order(uuid,uuid,text,text,text),
  soldkicks_ordinary_auction_review.resolve_storefront_bid_reference(uuid,uuid,uuid,integer,timestamptz),
  soldkicks_ordinary_auction_review.storefront_shipping_valid(jsonb) to sk_sb_storefront_order_exec;

-- No caller-supplied identity, economics, shipping, or winner. A worker can
-- apply only the operator-selected captured fixture, and only on this Preview.
create function soldkicks_ordinary_auction_review.run_storefront_sandbox_order_worker(
  p_origin text, p_deployment_id text, p_git_sha text
) returns uuid language sql volatile security definer set search_path='' as $fn$
  select soldkicks_ordinary_auction_review.apply_storefront_sandbox_order(
    o.listing_id,o.claim_id,p_origin,p_deployment_id,p_git_sha)
  from soldkicks_ordinary_auction_review.storefront_order_worker_scope s
  join soldkicks_ordinary_auction_review.storefront_order_outbox o on o.claim_id=s.claim_id
  where s.singleton and s.preview_origin=p_origin and s.deployment_id=p_deployment_id and s.git_sha=p_git_sha
    and s.begins_at<=clock_timestamp() and s.expires_at>clock_timestamp();
$fn$;
revoke all on function soldkicks_ordinary_auction_review.run_storefront_sandbox_order_worker(text,text,text)
  from public,anon,authenticated,service_role;
grant create on schema soldkicks_ordinary_auction_review to sk_sb_storefront_order_exec;
alter function soldkicks_ordinary_auction_review.run_storefront_sandbox_order_worker(text,text,text)
  owner to sk_sb_storefront_order_exec;
revoke create on schema soldkicks_ordinary_auction_review from sk_sb_storefront_order_exec;
grant execute on function soldkicks_ordinary_auction_review.run_storefront_sandbox_order_worker(text,text,text)
  to sk_sb_storefront_order_worker;
commit;
