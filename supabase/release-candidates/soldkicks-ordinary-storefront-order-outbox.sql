-- Apply after storefront-capture-evidence and storefront-confirmation-reservation in the isolated Sandbox only.
-- A stable order slot is not an order, shipping notice, or seller payout.
begin;
create table soldkicks_ordinary_auction_review.storefront_order_outbox (
  claim_id uuid primary key references soldkicks_ordinary_auction_review.storefront_capture_evidence(claim_id),
  listing_id uuid not null unique references public.sneaker_listings(id) on delete restrict,
  order_id uuid not null unique default gen_random_uuid(),
  staged_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_ordinary_auction_review.storefront_order_outbox enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_order_outbox
  from public,anon,authenticated,service_role;
create trigger preserve_storefront_order_outbox before update or delete
  on soldkicks_ordinary_auction_review.storefront_order_outbox for each row
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger preserve_storefront_order_outbox_table before truncate
  on soldkicks_ordinary_auction_review.storefront_order_outbox for each statement
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();

create function soldkicks_ordinary_auction_review.stage_storefront_order(
  p_claim uuid, p_listing uuid, p_event text, p_intent text, p_charge text
) returns uuid language plpgsql security invoker set search_path = '' as $fn$
declare
  slot soldkicks_ordinary_auction_review.storefront_order_outbox%rowtype;
begin
  -- Same private scope lock as capture and holds. Do not take the canonical
  -- listing lock after this lock: the bid writer takes listing first. This
  -- stages a private receipt only. A future writer must take the existing
  -- canonical lock order and revalidate listing, winner, order, and holds.
  perform 1 from soldkicks_ordinary_auction_review.scopes s
    join soldkicks_ordinary_auction_review.claims a
      on a.lane=s.lane and a.scope_id=s.scope_id
    join soldkicks_ordinary_auction_review.storefront_prepared_intents i on i.claim_id=a.claim_id
    join soldkicks_ordinary_auction_review.storefront_capture_evidence e on e.claim_id=a.claim_id
    join soldkicks_ordinary_auction_review.storefront_confirmations k on k.claim_id=a.claim_id
      and k.confirm_key='sk-storefront-test-confirm-v1:' || a.claim_id::text
    join soldkicks_ordinary_auction_review.storefront_lane_owners o
      on o.listing_id=s.listing_id and o.seller_id=s.seller_id and o.lane='ordinary_storefront_sandbox'
    where s.lane='ordinary_storefront' and s.scope_id=p_listing and s.listing_id=p_listing and not s.livemode
      and a.claim_id=p_claim and i.provider_intent=p_intent
      and e.provider_event=p_event and e.provider_charge=p_charge
    for update of s;
  if not found or exists (
    select 1 from soldkicks_ordinary_auction_review.winner_holds where claim_id=p_claim
  ) then return null; end if;

  select * into slot from soldkicks_ordinary_auction_review.storefront_order_outbox where claim_id=p_claim;
  if found then return case when slot.listing_id=p_listing then slot.order_id else null end; end if;

  if not exists (
    select 1 from public.sneaker_listings l
    where l.id=p_listing and l.listing_type='timed_auction' and l.status='active'
      and not l.is_official and not l.is_dropship and not l.ordinary_buy_now
      and l.stream_id is null and l.listing_group_id is null and l.moderated_at is null
  ) or exists (select 1 from public.orders where listing_id=p_listing)
    or exists (select 1 from public.storefront_preview_settlements where listing_id=p_listing)
    or exists (select 1 from public.sneaker_listings where storefront_relisted_from=p_listing)
    then return null; end if;

  insert into soldkicks_ordinary_auction_review.storefront_order_outbox(claim_id,listing_id)
    values(p_claim,p_listing) on conflict do nothing;
  select * into slot from soldkicks_ordinary_auction_review.storefront_order_outbox where claim_id=p_claim;
  if not found or slot.listing_id is distinct from p_listing then return null; end if;
  return slot.order_id;
end;
$fn$;
revoke all on function soldkicks_ordinary_auction_review.stage_storefront_order(uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;
commit;
