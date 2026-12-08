-- SoldKicks Sandbox only. This private mapping never updates the video stream or the live bids table.
begin;
create table soldkicks_winner_qa.room_links(
 room_id uuid primary key references public.live_streams(id),
 listing_id uuid not null references public.sneaker_listings(id),
 round_id uuid not null unique references soldkicks_winner_qa.rounds(id)
);
alter table soldkicks_winner_qa.room_links enable row level security;
revoke all on soldkicks_winner_qa.room_links from public,anon,authenticated,service_role;

create function soldkicks_winner_qa.follow_relist()
returns trigger language plpgsql set search_path='' as $$
begin
 if new.relist_id is not null and old.relist_id is null then
  update soldkicks_winner_qa.room_links set round_id=new.relist_id where round_id=new.id;
 end if;
 return new;
end $$;
revoke all on function soldkicks_winner_qa.follow_relist() from public,anon,authenticated,service_role;
create trigger winner_room_follow_relist after update of relist_id on soldkicks_winner_qa.rounds
 for each row execute function soldkicks_winner_qa.follow_relist();

create function public.soldkicks_winner_room_qa(op text,arg jsonb)
returns jsonb language sql volatile security definer set search_path='' as $$
 with roster as (
  select l.room_id,l.listing_id,r.id,r.seller_id,r.starts_at,r.ends_at,r.state,r.min_cents,
    coalesce(b.amount_cents+r.increment_cents,r.min_cents) as next_cents,b.amount_cents as top_cents,
    s.status='live' and s.pinned_listing_id=l.listing_id as active,
    exists(select 1 from soldkicks_winner_qa.rounds prev where prev.relist_id=r.id) as restarted
  from soldkicks_winner_qa.room_links l
  join soldkicks_winner_qa.rounds r on r.id=l.round_id
  join public.live_streams s on s.id=l.room_id and s.seller_id=r.seller_id
  join public.sneaker_listings retail on retail.id=l.listing_id and retail.seller_id=r.seller_id
  left join soldkicks_winner_qa.bids b on b.id=r.top_bid
  where r.seller_account=arg->>'sellerAccountId' and retail.listing_type='live_auction'
 )
 select case when op='room' then (
   select jsonb_build_object('roomId',q.room_id,'listingId',q.listing_id,'roundId',q.id,
    'sellerId',q.seller_id,'seller',q.seller_id=(arg->>'actorId')::uuid,'serverNow',clock_timestamp(),
    'startsAt',q.starts_at,'endsAt',q.ends_at,'state',q.state,'topCents',q.top_cents,
    'nextCents',q.next_cents,'active',q.active,'restarted',q.restarted)
   from roster q where q.room_id=(arg->>'roomId')::uuid and
    (q.seller_id=(arg->>'actorId')::uuid or exists(select 1 from soldkicks_winner_qa.consents k
      where k.buyer_id=(arg->>'actorId')::uuid and k.seller_account=arg->>'sellerAccountId'))
 ) when op='due' then (
   select coalesce(jsonb_agg(jsonb_build_object('roundId',q.id,'roomId',q.room_id,'sellerId',q.seller_id)), '[]'::jsonb)
   from (select * from roster where active and state in ('open','charging') and ends_at<=clock_timestamp()
     order by ends_at,id limit 10) q
 ) else null end
$$;
revoke all on function public.soldkicks_winner_room_qa(text,jsonb) from public,anon,authenticated;
grant execute on function public.soldkicks_winner_room_qa(text,jsonb) to service_role;
commit;
