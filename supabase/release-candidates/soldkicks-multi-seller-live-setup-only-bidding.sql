-- Review only. Ordinary live multi-seller path; no activation, gates stay
-- closed. Install after the setup-only-bids, entry-holds, and winner-auth
-- candidates, only after verifying existing rounds are drained.
-- Bidding is setup-only (verified account, saved card via SetupIntent,
-- shipping): no $10 first-bid entry hold is created, bound, or required.
-- Preserve all historical entry proofs and cleanup for old authorizations;
-- list/finish_entry_hold_cleanup stay available for any legacy bound hold.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
lock table soldkicks_auction_direct.multi_live_rounds,
 soldkicks_auction_direct.multi_live_entry_hold_attempts in share row exclusive mode;
do $guard$
begin
 if exists(select 1 from soldkicks_auction_direct.multi_live_rounds where state='open')
  or exists(select 1 from soldkicks_auction_direct.multi_live_entry_hold_attempts where finished_at is null)
 then raise exception 'Drain ordinary rounds and verify legacy hold cleanup before setup-only bidding'; end if;
end
$guard$;
-- Close creation only; retain existing provider cancellation and readback
-- paths. With no open rounds and no unfinished attempts at install, the
-- service-role-only bind/record entry functions have nothing left to bind
-- or record, and entry proofs no longer gate bidding or winner auth.
create or replace function public.soldkicks_auction_multi_live_reserve_entry_hold(p_round uuid,p_buyer uuid)
returns jsonb language sql security definer set search_path='' as $f$
 select null::jsonb
$f$;
-- Existing function grants are unchanged by CREATE OR REPLACE. Replacing the
-- winner-auth read drops the entry_proofs inner join on installs that took
-- the older winner-auth candidate, so a setup-only winner (buyer proof, no
-- entry hold) can read the exact auth claim.
create or replace function public.soldkicks_auction_multi_live_read_winner_auth_claim(p_room uuid,p_round uuid,p_buyer uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select public.soldkicks_auction_multi_live_read_exact_claim(r.round_id,c.claim_key)
 from soldkicks_auction_direct.multi_live_rounds r
 join soldkicks_auction_direct.multi_live_claims c on c.round_id=r.round_id
    and c.buyer_id=p_buyer and c.intent_id is not null
 join soldkicks_auction_direct.multi_seller_round_map m on m.round_id=r.round_id
    and row(r.room_id,r.listing_id,r.seller_id,r.seller_account)=row(m.room_id,m.listing_id,m.seller_id,m.account_id)
 join soldkicks_auction_direct.multi_live_stock_locks s on s.round_id=r.round_id and s.listing_id=r.listing_id
 join soldkicks_auction_direct.multi_live_buyer_proofs b on b.round_id=c.round_id and b.buyer_id=c.buyer_id
    and b.consent_id=c.consent_id and b.seller_account=r.seller_account
 join public.live_streams room on room.id=r.room_id and room.seller_id=r.seller_id and room.moderation_ended_at is null
 join public.sneaker_listings lot on lot.id=r.listing_id and lot.seller_id=r.seller_id and lot.status='queued'
   and lot.listing_type='live_auction' and not lot.is_official and not lot.is_dropship
 where r.round_id=p_round and r.room_id=p_room and r.state='claimed'
   and c.buyer_id<>r.seller_id and soldkicks_auction_direct.multi_seller_verified(c.buyer_id)
   and public.marketplace_listing_allows_new_trade(r.listing_id,c.buyer_id) is true
   and public.marketplace_user_trade_restricted(r.seller_id) is false
   and soldkicks_auction_direct.order_address_ok(b.shipping) is true
   and not exists(select 1 from soldkicks_auction_direct.multi_live_terminal h where h.round_id=p_round)
$f$;
commit;
