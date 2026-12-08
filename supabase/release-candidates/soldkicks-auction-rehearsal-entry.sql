-- Apply to the isolated SoldKicks Sandbox only; never include in production migrations.
begin;
create function public.soldkicks_rehearsal_entry_qa(op text,arg jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid := (arg->>'actorId')::uuid;
 room_id_ uuid := (arg->>'roomId')::uuid;
 listing_id_ uuid := (arg->>'listingId')::uuid;
 acct text := arg->>'sellerAccountId';
 room_ public.live_streams;
 item public.sneaker_listings;
 current_round soldkicks_winner_qa.rounds;
 round_id_ uuid;
 started timestamptz;
begin
 if actor is null or acct is null then return null; end if;
 select * into room_ from public.live_streams where id=room_id_ and status='live' for update;
 if not found then return null; end if;
 select r.* into current_round from soldkicks_winner_qa.room_links l
 join soldkicks_winner_qa.rounds r on r.id=l.round_id where l.room_id=room_id_;
 if op='enroll' then
   -- Enrollment records only a test Customer binding, not buyer consent.
   if actor=room_.seller_id or current_round.seller_account is distinct from acct
      or current_round.seller_id is distinct from room_.seller_id or current_round.state is distinct from 'open'
      or current_round.ends_at<=clock_timestamp() or room_.pinned_listing_id is null
      or not exists(select 1 from soldkicks_winner_qa.room_links l where l.room_id=room_id_
        and l.listing_id=room_.pinned_listing_id) then return null; end if;
   insert into soldkicks_winner_qa.consents(seller_account,buyer_id,customer_id)
   values(acct,actor,arg->>'customerId') on conflict (seller_account,buyer_id) do nothing;
   return 'true'::jsonb;
 end if;
 if op<>'start' or actor<>room_.seller_id or listing_id_ is null
    or not exists(select 1 from public.marketplace_profiles p where p.id=actor and p.seller_verified
                  and p.stripe_account_id=acct and p.stripe_account_country='US') then return null; end if;
 -- One fixture per room; retries never restart a countdown or create another round.
 if current_round.id is not null then
   if current_round.seller_account=acct and current_round.seller_id=actor and current_round.state='open' and exists(
     select 1 from soldkicks_winner_qa.room_links l where l.room_id=room_id_ and l.listing_id=listing_id_)
     then return jsonb_build_object('roundId',current_round.id); end if;
   return null;
 end if;
 if room_.pinned_listing_id is not null then return null; end if;
 select * into item from public.sneaker_listings where id=listing_id_ and seller_id=actor
   and listing_type='live_auction' and status='queued' and stream_id is null
   and is_official is false and is_dropship is false and coalesce(cardinality(photo_urls),0)>0
   and price_cents between 500 and 1000000 for update;
 if not found or exists(select 1 from public.orders where listing_id=listing_id_) then return null; end if;
 -- Label this selected Preview listing explicitly as a test fixture.
 started := clock_timestamp();
 update public.sneaker_listings set model_name=case when coalesce(model_name,'') like 'Sandbox QA Auction %'
   then model_name else 'Sandbox QA Auction '||coalesce(nullif(model_name,''),'Sneaker') end,
   stream_id=room_id_,status='active',ends_at=null,live_auto_payment=false where id=listing_id_;
 insert into soldkicks_winner_qa.rounds(seller_id,seller_account,starts_at,ends_at,min_cents,increment_cents)
 values(actor,acct,started,started+interval '5 minutes',item.price_cents,100) returning id into round_id_;
 insert into soldkicks_winner_qa.room_links(room_id,listing_id,round_id) values(room_id_,listing_id_,round_id_);
 insert into soldkicks_winner_qa.order_fixtures(round_id,listing_id) values(round_id_,listing_id_);
 update public.live_streams set pinned_listing_id=listing_id_ where id=room_id_;
 return jsonb_build_object('roundId',round_id_);
end $$;
revoke all on function public.soldkicks_rehearsal_entry_qa(text,jsonb) from public,anon,authenticated;
grant execute on function public.soldkicks_rehearsal_entry_qa(text,jsonb) to service_role;
create or replace function public.soldkicks_winner_room_qa(op text,arg jsonb)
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
 select case when op in ('room','room_rehearsal') then (
   select jsonb_build_object('roomId',q.room_id,'listingId',q.listing_id,'roundId',q.id,
    'sellerId',q.seller_id,'seller',q.seller_id=(arg->>'actorId')::uuid,'serverNow',clock_timestamp(),
    'startsAt',q.starts_at,'endsAt',q.ends_at,'state',q.state,'topCents',q.top_cents,
    'nextCents',q.next_cents,'active',q.active,'restarted',q.restarted)
   from roster q where q.room_id=(arg->>'roomId')::uuid and
    (op='room_rehearsal' or q.seller_id=(arg->>'actorId')::uuid or exists(select 1 from soldkicks_winner_qa.consents k
      where k.buyer_id=(arg->>'actorId')::uuid and k.seller_account=arg->>'sellerAccountId'))
 ) when op='due' then (
   select coalesce(jsonb_agg(jsonb_build_object('roundId',q.id,'roomId',q.room_id,'sellerId',q.seller_id)), '[]'::jsonb)
   from (select * from roster where active and state in ('open','charging') and ends_at<=clock_timestamp()
     order by ends_at,id limit 10) q
 ) else null end
$$;
revoke all on function public.soldkicks_winner_room_qa(text,jsonb) from public,anon,authenticated;
grant execute on function public.soldkicks_winner_room_qa(text,jsonb) to service_role;
create function soldkicks_winner_qa.keep_rehearsal_room_open()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.status='live' and old.pinned_listing_id is not null
    and (new.status is distinct from old.status or new.pinned_listing_id is distinct from old.pinned_listing_id)
    and exists(select 1 from soldkicks_winner_qa.room_links l join soldkicks_winner_qa.rounds r on r.id=l.round_id
      where l.room_id=old.id and l.listing_id=old.pinned_listing_id and r.state in ('open','charging'))
 then raise exception 'Wait for the Sandbox auction payment to finish or cancel the open round before ending the stream.'; end if;
 return new;
end $$;
revoke all on function soldkicks_winner_qa.keep_rehearsal_room_open() from public,anon,authenticated,service_role;
create trigger keep_rehearsal_room_open before update of status,pinned_listing_id on public.live_streams
 for each row execute function soldkicks_winner_qa.keep_rehearsal_room_open();
commit;
