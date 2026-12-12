-- Dormant, provider-disconnected Sandbox candidate. Apply only to an isolated
-- fixture after the ordinary auction scopes and storefront ownership fence.
-- No trigger is attached and no application role is granted entry.
begin;

create function soldkicks_ordinary_auction_review.admit_new_storefront_listing(
  p_listing uuid, p_seller uuid, p_livemode boolean
) returns boolean language plpgsql security invoker set search_path = '' as $fn$
declare
  item public.sneaker_listings%rowtype;
  seller public.ordinary_buy_now_sellers%rowtype;
  scope soldkicks_ordinary_auction_review.scopes%rowtype;
  observed_at timestamptz;
begin
  if p_listing is null or p_seller is null or p_livemode is distinct from false then return false; end if;

  -- The future canonical writer must call this after INSERT, before COMMIT
  -- or returning/publishing the new scheduled listing. A false (or error)
  -- means the caller must abort that transaction. Do not invoke via a
  -- second API request or use this as a route to import existing auctions.
  select * into item from public.sneaker_listings where id = p_listing for update;
  observed_at := clock_timestamp();
  if not found or item.seller_id is distinct from p_seller
    or item.listing_type is distinct from 'timed_auction' or item.status is distinct from 'active'
    or item.is_official is distinct from false or item.is_dropship is distinct from false
    or item.ordinary_buy_now is distinct from false or item.stream_id is not null
    or item.listing_group_id is not null or item.moderated_at is not null
    or item.storefront_starts_at is null or not isfinite(item.storefront_starts_at)
    or item.ends_at is null or not isfinite(item.ends_at)
    or item.storefront_starts_at <= observed_at or item.ends_at <= item.storefront_starts_at
    then return false; end if;

  -- Use the existing canonical ordinary seller binding; never trust an
  -- account ID, verification flag, terms, or window supplied by the client.
  -- An eventual provider transport must still re-read Stripe readiness.
  select * into seller from public.ordinary_buy_now_sellers where user_id = p_seller for share;
  if not found or seller.livemode is distinct from false or seller.ready is distinct from true
    or seller.accepted_at is null or not isfinite(seller.accepted_at) or seller.accepted_at > observed_at
    or seller.terms_version is distinct from '2026-12-12-direct-v1'
    or seller.stripe_account_id is null or seller.stripe_account_id = 'acct_1UhOA1LgC2aFSiLC'
    or seller.stripe_account_id !~ '^acct_[A-Za-z0-9]{4,120}$' then return false; end if;

  -- The existing lane fence rejects legacy, relisted, bid or already-open
  -- history on first bind. Even an exact replay must not proceed if legacy
  -- order or settlement evidence was inserted in an unfenced environment.
  if exists (select 1 from public.orders where listing_id = p_listing)
    or exists (select 1 from public.storefront_preview_settlements where listing_id = p_listing)
    then return false; end if;
  if not soldkicks_ordinary_auction_review.bind_ordinary_storefront_lane(p_listing, p_seller, false)
    then return false; end if;

  insert into soldkicks_ordinary_auction_review.scopes
    (lane,scope_id,listing_id,room_id,seller_id,seller_account,opens_at,closes_at,livemode)
    values ('ordinary_storefront',p_listing,p_listing,null,p_seller,seller.stripe_account_id,
      item.storefront_starts_at,item.ends_at,false) on conflict (lane,scope_id) do nothing;
  select * into scope from soldkicks_ordinary_auction_review.scopes
    where lane = 'ordinary_storefront' and scope_id = p_listing for update;
  if not found or scope.listing_id is distinct from p_listing or scope.room_id is not null
    or scope.seller_id is distinct from p_seller or scope.seller_account is distinct from seller.stripe_account_id
    or scope.opens_at is distinct from item.storefront_starts_at or scope.closes_at is distinct from item.ends_at
    or scope.livemode is distinct from false then
    -- A conflicting pre-existing scope must also undo a newly acquired lane.
    raise exception 'Ordinary storefront scope conflicts with canonical listing';
  end if;
  return true;
end;
$fn$;

revoke all on function soldkicks_ordinary_auction_review.admit_new_storefront_listing(uuid,uuid,boolean)
  from public, anon, authenticated, service_role;
commit;
