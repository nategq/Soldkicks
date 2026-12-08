-- Dormant; never install/apply to live from this candidate. Requires the exact
-- independent seller pilot, due-round, and buyer setup-consent candidates.
-- No existing route, role, trigger, policy, sale, or Official order is changed.
begin;
create table soldkicks_auction_direct.host_rooms(
  room_id uuid primary key references public.live_streams(id),
  seller_id uuid not null references public.marketplace_profiles(id),
  seller_account text not null check(seller_account ~ '^acct_[A-Za-z0-9]{4,120}$'
    and seller_account<>'acct_1UhWcfL3kS8Xmdg8'),
  buyer_a uuid not null references public.marketplace_profiles(id),
  buyer_b uuid not null references public.marketplace_profiles(id),
  check(buyer_a<>buyer_b and buyer_a<>seller_id and buyer_b<>seller_id)
);
create table soldkicks_auction_direct.host_preparations(
  round_id uuid primary key default gen_random_uuid(),
  room_id uuid not null references soldkicks_auction_direct.host_rooms(room_id),
  listing_id uuid not null references public.sneaker_listings(id),
  seller_id uuid not null,
  seller_account text not null,
  buyer_a uuid not null,
  buyer_b uuid not null,
  opening_cents int not null check(opening_cents between 500 and 1000000),
  state text not null default 'preparing' check(state in ('preparing','published','canceled')),
  created_at timestamptz not null,
  prepare_until timestamptz not null check(prepare_until>created_at),
  check(buyer_a<>buyer_b and buyer_a<>seller_id and buyer_b<>seller_id)
);
create unique index soldkicks_pilot_one_preparing_room on soldkicks_auction_direct.host_preparations(room_id) where state='preparing';
create unique index soldkicks_pilot_one_preparing_listing on soldkicks_auction_direct.host_preparations(listing_id) where state='preparing';
alter table soldkicks_auction_direct.host_rooms enable row level security;
alter table soldkicks_auction_direct.host_preparations enable row level security;
revoke all on soldkicks_auction_direct.host_rooms,soldkicks_auction_direct.host_preparations
  from public,anon,authenticated,service_role;

-- Read only readiness, not card or buyer details. The caller owns prep lock.
create function soldkicks_auction_direct.host_preparation_ready_count(
  prep soldkicks_auction_direct.host_preparations,p_at timestamptz
) returns int language plpgsql stable set search_path='' as $ready$
declare matched int;
begin
 if prep.state<>'preparing' or p_at>=prep.prepare_until then return 0; end if;
 select count(*) into matched from (
   select count(*) over (partition by b.session_id) sessions,
     count(*) over (partition by b.customer_id) customers,count(*) over (partition by b.payment_method_id) methods
   from soldkicks_auction_direct.buyer_setup_consent b where b.round_id=prep.round_id and b.room_id=prep.room_id and
     b.account_id=prep.seller_account and b.buyer_id in (prep.buyer_a,prep.buyer_b) and b.state='ready' and
     b.consent_id is not null and b.session_id is not null and b.customer_id is not null and b.payment_method_id is not null and
     b.verified_at between prep.created_at and p_at and
     public.marketplace_account_is_banned(b.buyer_id) is false and public.marketplace_user_trade_restricted(b.buyer_id) is false
 ) x where x.sessions=1 and x.customers=1 and x.methods=1;
 return matched;
end;
$ready$;
revoke all on function soldkicks_auction_direct.host_preparation_ready_count(soldkicks_auction_direct.host_preparations,timestamptz)
 from public,anon,authenticated,service_role;

-- Actor, account, invited buyer identities must come from a separately reviewed
-- first-party session/production Stripe/pilot binding adapter, never request JSON.
-- Lock order: seller profile/moderation -> pilot row -> room -> preparation
-- -> listing. Buyer setup owns preparation lock and never takes room/listing
-- row locks after it. An active round is observed without taking its lock; the
-- settlement worker may already hold that lock.
create function public.soldkicks_auction_pilot_host(
 p_operation text,p_actor uuid,p_account text,p_room uuid,
 p_round uuid default null,p_listing uuid default null,p_opening int default null,
 p_buyer_a uuid default null,p_buyer_b uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $host$
declare room public.live_streams%rowtype;
 h soldkicks_auction_direct.host_rooms%rowtype;
 prep soldkicks_auction_direct.host_preparations%rowtype;
 item public.sneaker_listings%rowtype;
 t timestamptz; opens timestamptz; closes timestamptz; n int; fence_ready boolean;
begin
 if p_operation is null or p_operation not in ('open_broadcast','prepare','start','cancel','end_broadcast','status') or
    p_actor is null or p_account is null or p_room is null then return jsonb_build_object('state','unavailable'); end if;
 perform 1 from public.marketplace_profiles s where s.id=p_actor and s.stripe_account_id is null for update;
 if not found or exists(select 1 from public.sneaker_listings x where x.seller_id=p_actor and x.is_official is true)
   then return jsonb_build_object('state','unavailable'); end if;
 perform 1 from public.soldkicks_live_direct_seller_pilot e where e.profile_id=p_actor
   and e.stripe_account_id=p_account and e.consent_version='soldkicks-live-direct-onboarding-v1' for share;
 if not found then return jsonb_build_object('state','unavailable'); end if;
 -- Let the same ordinary restriction check protect admissions, while allowing
 -- an already suspended owner to close/cancel an unstarted own pilot room.
 if p_operation in ('open_broadcast','prepare','start') then
   perform public.ensure_marketplace_live_access(p_actor);
   if public.marketplace_user_trade_restricted(p_actor) is distinct from false then
     return jsonb_build_object('state','unavailable'); end if;
 end if;
 select * into room from public.live_streams where id=p_room and seller_id=p_actor for update;
 if not found then return jsonb_build_object('state','unavailable'); end if;
 select * into h from soldkicks_auction_direct.host_rooms where room_id=p_room;
 if p_operation='open_broadcast' then
   if p_round is not null or p_listing is not null or p_opening is not null or
      room.status not in ('preparing','live') or room.moderation_ended_at is not null or room.pinned_listing_id is not null or
      p_buyer_a is null or p_buyer_b is null or p_buyer_a=p_buyer_b or p_actor in (p_buyer_a,p_buyer_b)
     then return jsonb_build_object('state','unavailable'); end if;
   if h.room_id is null then
      if room.status<>'preparing' then return jsonb_build_object('state','unavailable'); end if;
      insert into soldkicks_auction_direct.host_rooms values(p_room,p_actor,p_account,p_buyer_a,p_buyer_b);
   elsif row(h.seller_id,h.seller_account,h.buyer_a,h.buyer_b) is distinct from row(p_actor,p_account,p_buyer_a,p_buyer_b) then
      return jsonb_build_object('state','unavailable');
   end if;
   update public.live_streams set status='live' where id=p_room;
   return jsonb_build_object('state','live','roomId',p_room);
 end if;
 if h.room_id is null or row(h.seller_id,h.seller_account) is distinct from row(p_actor,p_account)
   or p_buyer_a is not null or p_buyer_b is not null then return jsonb_build_object('state','unavailable'); end if;
 if p_operation<>'end_broadcast' and (room.status<>'live' or room.moderation_ended_at is not null)
   then return jsonb_build_object('state','unavailable'); end if;
 if p_operation='status' then
   if p_round is not null or p_listing is not null or p_opening is not null then return jsonb_build_object('state','unavailable'); end if;
   select * into prep from soldkicks_auction_direct.host_preparations where room_id=p_room and state='preparing' for share;
   if found then
     t:=clock_timestamp();
     return jsonb_build_object('state',case when t>=prep.prepare_until then 'preparation_expired' else 'preparing' end,
       'roomId',p_room,'roundId',prep.round_id,'listingId',prep.listing_id,'openingBidCents',prep.opening_cents,
       'readyCount',soldkicks_auction_direct.host_preparation_ready_count(prep,t),'requiredCount',2);
   end if;
   return coalesce((select jsonb_build_object('state',state,'roomId',room_id,'roundId',round_id,'listingId',listing_id,
     'openedAt',opened_at,'closesAt',closes_at) from soldkicks_auction_direct.due_rounds
     where room_id=p_room and state in ('open','claimed') limit 1),jsonb_build_object('state','live','roomId',p_room));
 end if;
 if p_operation='end_broadcast' then
   if p_round is not null or p_listing is not null or p_opening is not null then return jsonb_build_object('state','unavailable'); end if;
   if exists(select 1 from soldkicks_auction_direct.due_rounds r where r.room_id=p_room and r.state in ('open','claimed'))
     or room.pinned_listing_id is not null then return jsonb_build_object('state','auction_in_progress'); end if;
   update soldkicks_auction_direct.host_preparations set state='canceled'
     where room_id=p_room and state='preparing';
   update public.live_streams set status='ended' where id=p_room and status in ('preparing','live');
   return jsonb_build_object('state','ended','roomId',p_room);
 end if;
 if p_operation='prepare' then
   if p_round is not null or p_listing is null or p_opening is null or p_opening not between 500 and 1000000
     or room.pinned_listing_id is not null
     or exists(select 1 from soldkicks_auction_direct.due_rounds r where r.room_id=p_room and r.state in ('open','claimed'))
     then return jsonb_build_object('state','unavailable'); end if;
   select * into prep from soldkicks_auction_direct.host_preparations where room_id=p_room and state='preparing' for update;
   if found then
     if row(prep.listing_id,prep.opening_cents) is distinct from row(p_listing,p_opening) or clock_timestamp()>=prep.prepare_until
       then return jsonb_build_object('state','existing_preparation','roundId',prep.round_id); end if;
     return jsonb_build_object('state','preparing','roundId',prep.round_id);
   end if;
 else
   if p_round is null or p_listing is not null or p_opening is not null then return jsonb_build_object('state','unavailable'); end if;
   select * into prep from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
   if not found then return jsonb_build_object('state','unavailable'); end if;
   if p_operation='cancel' then
     if prep.state='published' then return jsonb_build_object('state','auction_in_progress'); end if;
     if prep.state='preparing' then update soldkicks_auction_direct.host_preparations set state='canceled' where round_id=p_round; end if;
     return jsonb_build_object('state','canceled','roundId',p_round); -- Listing has never left queue.
   end if;
   if prep.state='published' then
     return (select jsonb_build_object('state',state,'roundId',round_id,'openedAt',opened_at,'closesAt',closes_at)
       from soldkicks_auction_direct.due_rounds where round_id=p_round);
   end if;
   if prep.state<>'preparing' or room.pinned_listing_id is not null then return jsonb_build_object('state','unavailable'); end if;
 end if;
 select * into item from public.sneaker_listings where id=coalesce(p_listing,prep.listing_id)
   and seller_id=p_actor and listing_type='live_auction' and status='queued' and stream_id is null
   and is_official is false and is_dropship is false and product_category='sneakers'
   and moderated_at is null and live_moderated_at is null and coalesce(cardinality(photo_urls),0)>0 for update;
 if not found
   or exists(select 1 from public.orders o where o.listing_id=item.id)
   or exists(select 1 from public.live_bid_holds w where w.listing_id=item.id and w.released_at is null)
   or exists(select 1 from soldkicks_auction_direct.due_rounds r where r.listing_id=item.id and r.state in ('open','claimed'))
   then return jsonb_build_object('state','unavailable'); end if;
 t:=clock_timestamp();
 if p_operation='prepare' then
   insert into soldkicks_auction_direct.host_preparations(room_id,listing_id,seller_id,seller_account,buyer_a,buyer_b,
     opening_cents,created_at,prepare_until)
     values(p_room,item.id,p_actor,p_account,h.buyer_a,h.buyer_b,p_opening,t,t+interval '15 minutes')
     returning * into prep;
   return jsonb_build_object('state','preparing','roundId',prep.round_id);
 end if;
 if t>=prep.prepare_until then return jsonb_build_object('state','preparation_expired'); end if;
 n:=soldkicks_auction_direct.host_preparation_ready_count(prep,t);
 if n<>2 then return jsonb_build_object('state','awaiting_buyers','requiredCount',2); end if;
 -- Existing legacy DB routines must never reach a published canonical room.
 -- A separately reviewed migration must provide a fixed, verified fence
 -- attestation function; absent or disabled must keep this writer dormant.
 if to_regprocedure('soldkicks_auction_direct.host_legacy_fences_ready()') is null
   then return jsonb_build_object('state','unavailable'); end if;
 execute 'select soldkicks_auction_direct.host_legacy_fences_ready()' into fence_ready;
 if fence_ready is distinct from true then return jsonb_build_object('state','unavailable'); end if;
 opens:=clock_timestamp(); closes:=opens+interval '5 minutes';
 if opens>=prep.prepare_until then return jsonb_build_object('state','preparation_expired'); end if;
 insert into soldkicks_auction_direct.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,
   opened_at,closes_at,state,opening_cents,increment_cents)
   values(p_round,p_room,item.id,p_actor,p_account,opens,closes,'open',prep.opening_cents,100);
 update public.sneaker_listings set stream_id=p_room,status='active',live_auto_payment=false,
   ends_at=closes,live_round_started_at=opens,price_cents=prep.opening_cents where id=item.id;
 update public.live_streams set pinned_listing_id=item.id where id=p_room;
 update soldkicks_auction_direct.host_preparations set state='published' where round_id=p_round;
 return jsonb_build_object('state','open','roundId',p_round,'openedAt',opens,'closesAt',closes);
exception when unique_violation or foreign_key_violation then return jsonb_build_object('state','unavailable');
end;
$host$;
revoke all on function public.soldkicks_auction_pilot_host(text,uuid,text,uuid,uuid,uuid,int,uuid,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_pilot_host(text,uuid,text,uuid,uuid,uuid,int,uuid,uuid)
 to service_role;
commit;
