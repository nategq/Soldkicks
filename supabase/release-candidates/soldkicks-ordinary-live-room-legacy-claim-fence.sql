-- Sandbox only, dormant. Keep the sandbox legacy claim path and winner rules
-- intact for untagged rounds. This is a deny-only fence, never an award sink.
begin;
-- Freeze existing claims while installing the trigger and backfilling their
-- lane. A unique lane row arbitrates even across stale transaction snapshots.
lock table soldkicks_auction_multi_test.claims in share row exclusive mode;

do $install$
begin
  if current_setting('soldkicks.ordinary_live_claim_fence_install',true)
      is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:ordinary-live-room'
    or to_regnamespace('soldkicks_auction_direct') is not null
    or not exists(select 1 from soldkicks_auction_multi_test.scope
      where singleton and database_ref='uorfkmptxsgwdkezacyc'
        and platform='acct_1UhOA1LgC2aFSiLC' and not livemode)
    then raise exception 'Not an approved ordinary Live Room Sandbox install'; end if;
  if exists(select 1 from soldkicks_ordinary_auction_review.scopes
    where lane='ordinary_live_room') then
    raise exception 'Install the claim fence before ordinary Live Room scope enrollment';
  end if;
end;
$install$;

create table soldkicks_ordinary_auction_review.live_room_claim_lanes (
  round_id uuid primary key,
  lane text not null check (lane in ('ordinary_live_room','legacy_sandbox'))
);
alter table soldkicks_ordinary_auction_review.live_room_claim_lanes enable row level security;
revoke all on soldkicks_ordinary_auction_review.live_room_claim_lanes from public, anon, authenticated, service_role;
insert into soldkicks_ordinary_auction_review.live_room_claim_lanes (round_id,lane)
  select round_id,'legacy_sandbox' from soldkicks_auction_multi_test.claims;

-- Install only before any ordinary scope exists. A tag must bind to the
-- previously staged exact due round, using the same lock as canonical close.
-- The tag is immutable: deleting/retagging must not restore the legacy lane.
create function soldkicks_ordinary_auction_review.fence_live_room_scope()
returns trigger language plpgsql security definer set search_path='' as $fence$
declare
  r soldkicks_auction_multi_test.due_rounds%rowtype;
begin
  if tg_op<>'INSERT' then
    if old.lane='ordinary_live_room' then raise exception 'Ordinary Live Room scope is immutable'; end if;
    if tg_op='DELETE' then return old; end if;
    if new.lane='ordinary_live_room' then raise exception 'Ordinary Live Room scope must be newly pinned'; end if;
    return new;
  end if;
  if new.lane<>'ordinary_live_room' then return new; end if;
  select * into r from soldkicks_auction_multi_test.due_rounds where round_id=new.scope_id for update;
  if not found or r.state<>'open' or clock_timestamp()>=r.closes_at
    or row(r.room_id,r.listing_id,r.seller_id,r.seller_account,r.opened_at,r.closes_at)
      is distinct from row(new.room_id,new.listing_id,new.seller_id,new.seller_account,new.opens_at,new.closes_at)
    or exists(select 1 from soldkicks_auction_multi_test.claims where round_id=r.round_id)
    then raise exception 'No exact unclaimed ordinary Live Room Sandbox round'; end if;
  perform 1 from public.ordinary_buy_now_sellers seller
    where seller.user_id=r.seller_id and seller.stripe_account_id=r.seller_account
      and seller.ready and not seller.livemode and seller.terms_version='2026-12-12-direct-v1'
      and seller.stripe_account_id not in ('acct_1UhOA1LgC2aFSiLC','acct_1UhWcfL3kS8Xmdg8') for share;
  if not found then raise exception 'No verified ordinary Live Room Sandbox Seller'; end if;
  insert into soldkicks_ordinary_auction_review.live_room_claim_lanes(round_id,lane)
    values(r.round_id,'ordinary_live_room') on conflict (round_id) do nothing;
  if not found then raise exception 'No exact unclaimed ordinary Live Room Sandbox round'; end if;
  return new;
end;
$fence$;
revoke all on function soldkicks_ordinary_auction_review.fence_live_room_scope()
  from public, anon, authenticated, service_role;
create trigger guard_ordinary_live_room_scope before insert or update or delete
  on soldkicks_ordinary_auction_review.scopes for each row
  execute function soldkicks_ordinary_auction_review.fence_live_room_scope();

create function soldkicks_ordinary_auction_review.deny_legacy_live_room_claim()
returns trigger language plpgsql security definer set search_path='' as $deny$
begin
  -- Shared serialization point: claim and ordinary tagging cannot cross.
  perform 1 from soldkicks_auction_multi_test.due_rounds where round_id=new.round_id for update;
  insert into soldkicks_ordinary_auction_review.live_room_claim_lanes(round_id,lane)
    values(new.round_id,'legacy_sandbox') on conflict (round_id) do nothing;
  if not found and not exists(select 1 from soldkicks_ordinary_auction_review.live_room_claim_lanes
    where round_id=new.round_id and lane='legacy_sandbox') then
    -- Abort canonical legacy acquisition before the caller changes its round
    -- state. Never return NULL here: legacy acquisition assumes a claim row.
    raise exception 'Legacy settlement unavailable for ordinary Live Room Sandbox round';
  end if;
  return new;
end;
$deny$;
revoke all on function soldkicks_ordinary_auction_review.deny_legacy_live_room_claim()
  from public, anon, authenticated, service_role;
create trigger block_ordinary_legacy_live_room_claim before insert
  on soldkicks_auction_multi_test.claims for each row
  execute function soldkicks_ordinary_auction_review.deny_legacy_live_room_claim();
commit;
