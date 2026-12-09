-- Sandbox only. An unverified entry attempt is not an accepted bid.
create or replace function public.soldkicks_auction_multi_test_close_empty_round(
 p_platform text,p_origin text,p_room uuid,p_actor uuid,p_round uuid
) returns text language plpgsql security definer set search_path='' as $close$
declare r soldkicks_auction_multi_test.due_rounds%rowtype;
begin
 if public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin) is null then return 'unavailable'; end if;
 -- Observe the same lock order as the mapped worker, before locking the round.
 perform 1 from soldkicks_auction_multi_test.due_rounds candidate
  join soldkicks_auction_multi_test.live_streams room on room.id=candidate.room_id
  join soldkicks_auction_multi_test.sneaker_listings item on item.id=candidate.listing_id
  where candidate.room_id=p_room and candidate.round_id=p_round and candidate.seller_id=p_actor
  for update of room,item;
 if not found then return 'unavailable'; end if;
 select * into r from soldkicks_auction_multi_test.due_rounds
  where room_id=p_room and round_id=p_round and seller_id=p_actor for update;
 if not found or not exists (
   select 1 from soldkicks_auction_multi_test.host_rooms h
    where h.room_id=r.room_id and h.seller_id=r.seller_id and h.seller_account=r.seller_account
 ) then return 'unavailable'; end if;
 if r.state not in ('open','no_bid') or clock_timestamp()<r.closes_at or exists (
   select 1 from soldkicks_auction_multi_test.accepted_bids b where b.round_id=r.round_id
 ) then return 'unavailable'; end if;

 -- The bid writer takes this same round lock and rechecks the database clock.
 -- Leave provider attempts intact so an operator can reconcile them independently.
 if r.state='open' then
   update soldkicks_auction_multi_test.due_rounds set state='no_bid' where round_id=r.round_id;
 end if;
 if exists (
   select 1 from soldkicks_auction_multi_test.entry_attempts a
    where a.round_id=r.round_id and not exists (
     select 1 from soldkicks_auction_multi_test.entry_evidence e
      where e.round_id=a.round_id and e.buyer_id=a.buyer_id and e.consent_id=a.consent_id
    )
 ) then return 'closed_entry_review'; end if;

 -- Only unpin the exact listing still assigned to this round.
 perform 1 from soldkicks_auction_multi_test.live_streams
  where id=r.room_id and seller_id=r.seller_id and pinned_listing_id=r.listing_id for update;
 if not found then return 'closed'; end if;
 update soldkicks_auction_multi_test.sneaker_listings
   set status='queued',stream_id=null,ends_at=null,live_round_started_at=null
   where id=r.listing_id and seller_id=r.seller_id and stream_id=r.room_id
     and status='active' and ends_at=r.closes_at and live_round_started_at=r.opened_at
     and moderated_at is null and live_moderated_at is null;
 if found then
   update soldkicks_auction_multi_test.live_streams set pinned_listing_id=null where id=r.room_id;
 end if;
 return 'closed';
end;
$close$;
revoke all on function public.soldkicks_auction_multi_test_close_empty_round(text,text,uuid,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_test_close_empty_round(text,text,uuid,uuid,uuid) to service_role;
