-- Isolated Sandbox candidate. Mounts only the already designed lane fence,
-- preserving its behavior for unmarked and legacy rows. After worker roles.
begin;
do $install$
begin
  if current_setting('soldkicks.ordinary_storefront_guard_install_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-guarded-order-v1'
    or to_regclass('soldkicks_ordinary_auction_review.storefront_order_worker_scope') is null
  then raise exception 'Ordinary storefront Sandbox guarded order installation denied'; end if;
end;
$install$;
create or replace function soldkicks_ordinary_auction_review.guard_legacy_storefront_writer()
returns trigger language plpgsql security definer set search_path = '' as $fn$
declare
  current_listing public.sneaker_listings%rowtype;
  stored_lane text;
begin
  if tg_table_schema <> 'public' or tg_table_name not in ('storefront_preview_settlements','orders')
    or tg_op not in ('INSERT','UPDATE') then
    raise exception 'Unexpected legacy storefront guard target' using errcode = '55000';
  end if;
  if new.listing_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.listing_id is not distinct from old.listing_id then return new; end if;

  -- In the normal legacy order path, do not take a lock or add any evidence
  -- for Official, Live Room or other non-storefront rows. Even if a marked
  -- listing later loses its storefront shape, its owner never becomes legacy.
  select lane into stored_lane from soldkicks_ordinary_auction_review.storefront_lane_owners
    where listing_id = new.listing_id;
  if stored_lane = 'ordinary_storefront_sandbox' then
    -- Ordinary is never accepted by the legacy preview settlement table.
    -- For actual order insertion only, the isolated restricted executor wrote
    -- one proof in exactly this transaction after taking the canonical locks.
    if tg_table_name='orders' and tg_op='INSERT' then
      if exists (
        select 1 from soldkicks_ordinary_auction_review.storefront_order_write_proofs p
        join soldkicks_ordinary_auction_review.storefront_order_outbox o on o.order_id=p.order_id
        join soldkicks_ordinary_auction_review.storefront_order_worker_scope w on w.claim_id=o.claim_id
        join soldkicks_ordinary_auction_review.storefront_bridge_scope e
          on e.preview_origin=w.preview_origin and e.deployment_id=w.deployment_id and e.git_sha=w.git_sha
        join soldkicks_ordinary_auction_review.claims a on a.claim_id=o.claim_id
        join soldkicks_ordinary_auction_review.scopes s on s.lane=a.lane and s.scope_id=a.scope_id
        join soldkicks_ordinary_auction_review.consents c on c.lane=a.lane and c.scope_id=a.scope_id and c.bid_id=a.winning_bid_id
        join soldkicks_ordinary_auction_review.storefront_prepared_intents i on i.claim_id=a.claim_id
        join soldkicks_ordinary_auction_review.storefront_capture_evidence x on x.claim_id=a.claim_id
        join soldkicks_ordinary_auction_review.storefront_confirmations k on k.claim_id=a.claim_id
        join public.sneaker_listings l on l.id=o.listing_id
        where p.order_id=new.id and o.listing_id=new.listing_id and p.issuer='sk_sb_storefront_order_exec'
          and p.transaction_id=pg_current_xact_id() and p.backend_pid=pg_backend_pid()
          and p.issued_at=new.checkout_expires_at and w.begins_at<=p.issued_at and w.expires_at>p.issued_at
          and e.singleton and e.enabled and e.project_id='prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx'
          and e.protection_evidence='vercel_control_plane_and_signed_out_probe'
          and e.verified_at<=p.issued_at and e.expires_at>p.issued_at
          and s.lane='ordinary_storefront' and not s.livemode and s.listing_id=o.listing_id
          and s.seller_id=new.seller_id and s.seller_account=new.stripe_account_id and c.buyer_id=new.buyer_id
          and c.amount_cents=new.amount_cents and c.fee_cents=new.fee_cents
          and i.provider_intent=new.stripe_payment_intent_id and i.ship_to=new.shipping
          and l.listing_type='timed_auction' and l.status='active' and l.ends_at<=p.issued_at
          and l.high_bidder_id=c.buyer_id and l.high_bid_cents=c.amount_cents and l.moderated_at is null
          and new.status='awaiting_shipment' and new.stripe_session_id is null
          and new.payment_livemode is false and new.is_official is false and new.is_dropship is false
          and not exists(select 1 from soldkicks_ordinary_auction_review.winner_holds h where h.claim_id=o.claim_id)
      ) then return new; end if;
    end if;
    raise exception 'This storefront settlement is owned by the ordinary Sandbox lane';
  end if;
  if stored_lane = 'legacy' then return new; end if;
  select * into current_listing from public.sneaker_listings where id = new.listing_id
    and listing_type = 'timed_auction' and storefront_starts_at is not null
    and not is_official and not is_dropship and not ordinary_buy_now
    and stream_id is null and listing_group_id is null for update;
  if not found then return new; end if;

  insert into soldkicks_ordinary_auction_review.storefront_lane_owners (listing_id, seller_id, lane)
    values (current_listing.id, current_listing.seller_id, 'legacy') on conflict (listing_id) do nothing;
  select lane into stored_lane from soldkicks_ordinary_auction_review.storefront_lane_owners
    where listing_id = new.listing_id;
  if stored_lane is distinct from 'legacy' then
    raise exception 'This storefront settlement is owned by the ordinary Sandbox lane';
  end if;
  return new;
end;
$fn$;

revoke all on function soldkicks_ordinary_auction_review.guard_legacy_storefront_writer()
  from public,anon,authenticated,service_role,sk_sb_storefront_order_worker,sk_sb_storefront_order_exec;
create trigger guard_ordinary_storefront_orders before insert or update of listing_id on public.orders
  for each row execute function soldkicks_ordinary_auction_review.guard_legacy_storefront_writer();
create trigger guard_ordinary_storefront_legacy_settlements before insert or update of listing_id on public.storefront_preview_settlements
  for each row execute function soldkicks_ordinary_auction_review.guard_legacy_storefront_writer();
commit;
