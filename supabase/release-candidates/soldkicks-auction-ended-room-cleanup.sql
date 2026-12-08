-- Isolated SoldKicks Sandbox only. Apply after ready-before-clock.
begin;
create table soldkicks_winner_qa.ended_preparations (
 room_id uuid primary key,
 round_id uuid not null unique references soldkicks_winner_qa.rounds(id),
 listing_id uuid not null,
 seller_id uuid not null,
 seller_account text not null,
 returned_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_winner_qa.ended_preparations enable row level security;
revoke all on soldkicks_winner_qa.ended_preparations from public,anon,authenticated,service_role;

-- Never call the legacy finish/settlement RPC for a Sandbox rehearsal.
create function public.soldkicks_finish_rehearsal_room_qa(p_room uuid,p_seller uuid,p_account text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 room_ public.live_streams;
 link_ soldkicks_winner_qa.room_links;
 round_ soldkicks_winner_qa.rounds;
 item_ public.sneaker_listings;
begin
 if p_account is null or p_account !~ '^acct_[A-Za-z0-9]{4,100}$' then return null; end if;
 select * into room_ from public.live_streams where id=p_room and seller_id=p_seller for update;
 if not found then return null; end if;
 if exists(select 1 from soldkicks_winner_qa.ended_preparations where room_id=p_room) then
   if room_.status is distinct from 'ended' or not exists(select 1 from soldkicks_winner_qa.ended_preparations
     where room_id=p_room and seller_id=p_seller and seller_account=p_account) then return null; end if;
   return jsonb_build_object('listingRequeued',true);
 end if;

 select * into link_ from soldkicks_winner_qa.room_links where room_id=p_room;
 if not found then
   if room_.status='ended' then return jsonb_build_object('listingRequeued',false); end if;
   if room_.pinned_listing_id is not null then return null; end if;
   update public.live_streams set status='ended' where id=p_room and seller_id=p_seller;
   return jsonb_build_object('listingRequeued',false);
 end if;
 select * into round_ from soldkicks_winner_qa.rounds where id=link_.round_id for update;
 if not found or round_.seller_id is distinct from p_seller or round_.seller_account is distinct from p_account or
   (room_.pinned_listing_id is distinct from link_.listing_id and
     not (room_.status='ended' and room_.pinned_listing_id is null)) then return null; end if;

 -- Re-read after taking the round lock. The signed relist path updates
 -- round then room link, so don't hold the link while waiting on it.
 perform 1 from soldkicks_winner_qa.room_links where room_id=p_room and round_id=round_.id
   and listing_id=link_.listing_id for update;
 if not found then return null; end if;

 if round_.state in ('paid','failed','canceled','closed') then
   if room_.status<>'ended' then update public.live_streams set status='ended' where id=p_room and seller_id=p_seller; end if;
   return jsonb_build_object('listingRequeued',false);
 end if;
 if round_.state<>'preparing' or round_.top_bid is not null or round_.intent_id is not null or
   round_.claim_key is not null or round_.relist_id is not null or
   exists(select 1 from soldkicks_winner_qa.bids where round_id=round_.id) or
   exists(select 1 from soldkicks_winner_qa.card_checks where round_id=round_.id)
 then return null; end if;

 select * into item_ from public.sneaker_listings where id=link_.listing_id and seller_id=p_seller
   and listing_type='live_auction' and is_official is false and is_dropship is false for update;
 if not found or item_.live_auto_payment is distinct from false or item_.ends_at is not null or
   not ((item_.status='active' and item_.stream_id is not distinct from p_room) or
        (room_.status='ended' and item_.status='queued' and item_.stream_id is null)) or
   exists(select 1 from public.orders where listing_id=item_.id) or
   not exists(select 1 from soldkicks_winner_qa.order_fixtures
       where round_id=round_.id and listing_id=item_.id and active)
 then return null; end if;

 update soldkicks_winner_qa.rounds set state='canceled' where id=round_.id and state='preparing';
 update soldkicks_winner_qa.order_fixtures set active=false where round_id=round_.id and listing_id=item_.id;
 insert into soldkicks_winner_qa.ended_preparations(room_id,round_id,listing_id,seller_id,seller_account)
   values(p_room,round_.id,item_.id,p_seller,p_account);
 delete from soldkicks_winner_qa.room_links where room_id=p_room and round_id=round_.id and listing_id=item_.id;
 update public.live_streams set status='ended',pinned_listing_id=null where id=p_room and seller_id=p_seller;
 update public.sneaker_listings set stream_id=null,status='queued',ends_at=null where id=item_.id and seller_id=p_seller;
 return jsonb_build_object('listingRequeued',true);
end $$;
revoke all on function public.soldkicks_finish_rehearsal_room_qa(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_finish_rehearsal_room_qa(uuid,uuid,text) to service_role;
-- A previously ended stream isn't shown in Studio. Sweep its exact unstarted
-- preparations when this seller explicitly asks to prepare a new room.
create function public.soldkicks_requeue_ended_preparations_qa(p_seller uuid,p_account text)
returns void language plpgsql security definer set search_path='' as $$
declare stale uuid;
begin
 for stale in select room.id from public.live_streams room
   join soldkicks_winner_qa.room_links l on l.room_id=room.id
   join soldkicks_winner_qa.rounds r on r.id=l.round_id
   where room.seller_id=p_seller and room.status='ended' and
     r.seller_id=p_seller and r.seller_account=p_account and r.state='preparing'
   order by room.id limit 10
 loop
   perform public.soldkicks_finish_rehearsal_room_qa(stale,p_seller,p_account);
 end loop;
end $$;
revoke all on function public.soldkicks_requeue_ended_preparations_qa(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_requeue_ended_preparations_qa(uuid,text) to service_role;
commit;
