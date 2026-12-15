-- Read-only projection. Install after ordinary proxy timers and stock-release.
begin;
set local lock_timeout='3s';
create or replace function public.soldkicks_auction_multi_live_browser_actor(p_room uuid,p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('roomId',r.id,'role',case when r.seller_id=p_actor then 'seller' else 'buyer' end,
  'roomLive',r.status='live','sellerId',r.seller_id,'accountId',b.account_id,'roundId',a.round_id,'listingId',a.listing_id,
  'listingLabel',left(concat_ws(' ',l.brand,l.model_name),140),
  'state',case when a.round_id is null then 'idle'
     when d.outcome='paid' then 'paid'
     when d.outcome in ('quarantined','zero_capture_fenced') then 'closed'
     when w.state='claimed' then 'settling'
     when w.state='no_bid' or (w.state='open' and w.closes_at<=statement_timestamp()) then 'closed'
     when w.state='open' then 'open' when a.expires_at<=statement_timestamp() then 'closed' else 'preparing' end,
  'sellerPaymentFailure',case when p_actor=r.seller_id then case
    when d.outcome='zero_capture_fenced' and d.order_id is null then 'relist_pending'
    when a.round_id is null and prior.release_reason='verified_zero_capture'
      and exists(select 1 from public.sneaker_listings rel
         where rel.id=prior.listing_id and rel.seller_id=r.seller_id and rel.status='queued'
           and rel.listing_type='live_auction' and rel.stream_id is null and not rel.is_official and not rel.is_dropship
           and not rel.live_auto_payment and rel.moderated_at is null and rel.live_moderated_at is null
           and not exists(select 1 from soldkicks_auction_direct.multi_live_stock_locks k where k.listing_id=rel.id))
    then 'relist_ready' end end,
  'serverNow',statement_timestamp(),'startsAt',w.opened_at,'endsAt',w.closes_at,
  'nextCents',coalesce(leader.amount_cents+coalesce(w.increment_cents,cfg.increment_cents,a.increment_cents),a.opening_cents),
  'enhancedBidding',true,'currentCents',leader.amount_cents,'leading',coalesce(leader.buyer_id=p_actor,false),
  'timerMode',cfg.timer_mode,'durationSeconds',cfg.duration_seconds,
  'incrementCents',coalesce(w.increment_cents,cfg.increment_cents,a.increment_cents,100),
  'yourMaxCents',my_offer.max_cents,
  'cardReady',s.method_id is not null or p.buyer_id is not null,'shippingReady',p.buyer_id is not null,
  'readyToBid',p.buyer_id is not null,'entryReleased',e.buyer_id is not null,
  'canBid',p_actor<>r.seller_id and public.marketplace_listing_allows_new_trade(a.listing_id,p_actor),
  'winnerSeat',w.state='claimed' and d.round_id is null and exists(select 1 from soldkicks_auction_direct.multi_live_claims winner where winner.round_id=a.round_id and winner.buyer_id=p_actor),
  'orderId',case when d.outcome='paid' and exists(select 1 from soldkicks_auction_direct.multi_live_claims winner where winner.round_id=a.round_id and winner.buyer_id=p_actor) then d.order_id else null end,
  'readyCount',case when p_actor=r.seller_id then
    (select count(*) from soldkicks_auction_direct.multi_live_buyer_proofs ready where ready.round_id=a.round_id
      and soldkicks_auction_direct.multi_seller_verified(ready.buyer_id)) else null end,
  'lots',case when p_actor=r.seller_id then (select coalesce(jsonb_agg(z), '[]') from (
   select q.id,left(concat_ws(' ',q.brand,q.model_name),140) label from public.sneaker_listings q
   where q.seller_id=r.seller_id and q.listing_type='live_auction' and q.status='queued' and q.stream_id is null
    and not q.is_official and not q.is_dropship and not q.live_auto_payment and q.moderated_at is null and q.live_moderated_at is null
    and not exists(select 1 from soldkicks_auction_direct.multi_live_stock_locks k where k.listing_id=q.id)
   order by q.id limit 20) z) else '[]'::jsonb end)
 from public.live_streams r
 join soldkicks_auction_direct.multi_seller_bindings b on b.seller_id=r.seller_id and b.account_id is not null
 left join soldkicks_auction_direct.multi_seller_round_admissions_v1 a on a.room_id=r.id and a.retired_at is null and a.account_id=b.account_id
 left join lateral (
   select old.listing_id,release.reason as release_reason
   from soldkicks_auction_direct.multi_live_rounds old
   left join soldkicks_auction_direct.multi_live_stock_releases release
     on release.round_id=old.round_id and release.listing_id=old.listing_id
   where p_actor=r.seller_id and a.round_id is null and old.room_id=r.id
     and old.seller_id=r.seller_id and old.seller_account=b.account_id
   order by old.opened_at desc,old.round_id desc limit 1
 ) prior on true
 left join public.sneaker_listings l on l.id=a.listing_id
 left join soldkicks_auction_direct.multi_live_rounds w on w.round_id=a.round_id
 left join soldkicks_auction_direct.multi_live_round_policy cfg on cfg.round_id=a.round_id
 left join soldkicks_auction_direct.multi_live_proxy_offers my_offer on my_offer.round_id=a.round_id and my_offer.buyer_id=p_actor and my_offer.is_max
 left join lateral (
   select h.amount_cents,h.buyer_id from soldkicks_auction_direct.multi_live_bids h
    where h.round_id=a.round_id order by h.amount_cents desc,h.accepted_at,h.bid_id limit 1
 ) leader on true
 left join soldkicks_auction_direct.multi_live_disposition d on d.round_id=a.round_id
 left join soldkicks_auction_direct.multi_live_browser_setup s on s.round_id=a.round_id and s.buyer_id=p_actor and s.account_id=b.account_id
 left join soldkicks_auction_direct.multi_live_buyer_proofs p on p.round_id=a.round_id and p.buyer_id=p_actor and p.seller_account=b.account_id
 left join soldkicks_auction_direct.multi_live_entry_proofs e on e.round_id=a.round_id and e.buyer_id=p_actor
 where r.id=p_room and (
   (public.soldkicks_auction_multi_live_browser_room(p_room)
     and (r.status='live' or (r.status='ended' and (w.state='claimed' or d.outcome='paid') and
       exists(select 1 from soldkicks_auction_direct.multi_live_claims winner where winner.round_id=a.round_id and winner.buyer_id=p_actor))))
   -- A naturally ended broadcast may still settle or release inventory. The
   -- seller may read the failure only; POST writes separately require roomLive.
   or (r.status='ended' and p_actor=r.seller_id and
     ((d.outcome='zero_capture_fenced' and d.order_id is null) or prior.release_reason='verified_zero_capture'))
 )
   and r.moderation_ended_at is null and r.pinned_listing_id is null
   and soldkicks_auction_direct.multi_live_browser_enabled()
   and soldkicks_auction_direct.multi_seller_verified(p_actor)
   and soldkicks_auction_direct.multi_seller_verified(r.seller_id)
   and not soldkicks_auction_direct.multi_seller_existing(r.seller_id,b.account_id)
   and (w.round_id is not null or b.eligible)
$f$;
commit;
