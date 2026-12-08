-- DORMANT. Apply in an isolated rehearsal after host, buyer setup and shipping.
-- Only a trusted, signed-in API may pass a server-pinned pilot host/account.
begin;

create function soldkicks_auction_direct.actor_room_matches(p_room uuid,p_actor uuid,p_host uuid,p_account text)
returns boolean language sql stable security definer set search_path='' as $scope$
 select exists(select 1 from soldkicks_auction_direct.host_rooms h
   join public.live_streams r on r.id=h.room_id and r.seller_id=h.seller_id
   join public.soldkicks_live_direct_seller_pilot e on e.profile_id=h.seller_id and e.stripe_account_id=h.seller_account
   join public.marketplace_profiles s on s.id=h.seller_id
   join public.marketplace_profiles a on a.id=p_actor
   where h.room_id=p_room and h.seller_id=p_host and h.seller_account=p_account
     and p_account~'^acct_[A-Za-z0-9]{4,120}$' and p_account<>'acct_1UhWcfL3kS8Xmdg8'
     and e.consent_version='soldkicks-live-direct-onboarding-v1' and s.stripe_account_id is null
     and r.status='live' and r.moderation_ended_at is null
     and p_actor in (h.seller_id,h.buyer_a,h.buyer_b)
     and public.marketplace_account_is_banned(h.seller_id) is false
     and public.marketplace_user_trade_restricted(h.seller_id) is false
     and public.marketplace_account_is_banned(p_actor) is false
     and public.marketplace_user_trade_restricted(p_actor) is false
     and not exists(select 1 from public.sneaker_listings item where item.seller_id=h.seller_id and item.is_official is true))
$scope$;
revoke all on function soldkicks_auction_direct.actor_room_matches(uuid,uuid,uuid,text)
 from public,anon,authenticated,service_role;

-- Same aggregate drives host status AND the server-side start decision.
-- Count payment objects as distinct before checking the shipping bit.
create or replace function soldkicks_auction_direct.host_preparation_ready_count(
  prep soldkicks_auction_direct.host_preparations,p_at timestamptz
) returns int language plpgsql stable set search_path='' as $ready$
declare matched int;
begin
 if prep.state<>'preparing' or p_at>=prep.prepare_until then return 0; end if;
 select count(*) into matched from (
   select b.buyer_id,b.consent_id,count(*) over(partition by b.session_id) sessions,
     count(*) over(partition by b.customer_id) customers,count(*) over(partition by b.payment_method_id) methods
   from soldkicks_auction_direct.buyer_setup_consent b where b.round_id=prep.round_id and b.room_id=prep.room_id and
     b.account_id=prep.seller_account and b.buyer_id in (prep.buyer_a,prep.buyer_b) and b.state='ready' and
     b.consent_id is not null and b.session_id is not null and b.customer_id is not null and b.payment_method_id is not null and
     b.verified_at between prep.created_at and p_at and
     public.marketplace_account_is_banned(b.buyer_id) is false and public.marketplace_user_trade_restricted(b.buyer_id) is false
 ) x where x.sessions=1 and x.customers=1 and x.methods=1
   and public.soldkicks_auction_has_buyer_shipping(prep.room_id,prep.round_id,x.buyer_id,x.consent_id);
 return matched;
end;
$ready$;
revoke all on function soldkicks_auction_direct.host_preparation_ready_count(soldkicks_auction_direct.host_preparations,timestamptz)
 from public,anon,authenticated,service_role;

-- No viewer receives addresses, roster IDs, consent IDs or provider references.
create function public.soldkicks_auction_read_actor_view(p_room uuid,p_actor uuid,p_host uuid,p_account text)
returns jsonb language plpgsql stable security definer set search_path='' as $view$
declare h soldkicks_auction_direct.host_rooms; p soldkicks_auction_direct.host_preparations;
  r soldkicks_auction_direct.due_rounds; t timestamptz:=statement_timestamp();
  phase text; next_cents integer; starts timestamptz; ends timestamptz;
  card boolean:=false; shipping boolean:=false; eligible boolean:=false; consent uuid; response jsonb;
begin
 if not soldkicks_auction_direct.actor_room_matches(p_room,p_actor,p_host,p_account) then return null; end if;
 select * into h from soldkicks_auction_direct.host_rooms where room_id=p_room;
 select * into p from soldkicks_auction_direct.host_preparations x where x.room_id=p_room and x.seller_id=p_host
  and x.seller_account=p_account and x.buyer_a=h.buyer_a and x.buyer_b=h.buyer_b
  and x.state='preparing' and x.prepare_until>t order by x.created_at desc limit 1;
 if found then
   phase:='preparing'; next_cents:=p.opening_cents;
 else
   select x.* into r from soldkicks_auction_direct.due_rounds x
    join soldkicks_auction_direct.host_preparations y on y.round_id=x.round_id and y.room_id=x.room_id and
      y.seller_id=x.seller_id and y.seller_account=x.seller_account and y.listing_id=x.listing_id
    where x.room_id=p_room and x.seller_id=p_host and x.seller_account=p_account and y.state='published'
      and y.buyer_a=h.buyer_a and y.buyer_b=h.buyer_b
    order by x.opened_at desc,x.round_id limit 1;
   if not found then return null; end if;
   select * into p from soldkicks_auction_direct.host_preparations where round_id=r.round_id;
   starts:=r.opened_at; ends:=r.closes_at;
   phase:=case r.state when 'paid_terminal' then 'paid' when 'zero_capture_terminal' then 'relisted'
     when 'no_bid' then 'closed' when 'canceled' then 'canceled' else 'settling' end;
   if r.state='open' and t>=r.opened_at and t<r.closes_at and exists (
     select 1 from public.live_streams v join public.sneaker_listings i on i.id=v.pinned_listing_id
     where v.id=r.room_id and v.pinned_listing_id=r.listing_id and i.seller_id=r.seller_id and i.status='active'
       and i.listing_type='live_auction' and i.is_official is false and i.is_dropship is false and i.stream_id=r.room_id
       and i.moderated_at is null and i.live_moderated_at is null and i.live_auto_payment is false
       and i.ends_at=r.closes_at and i.live_round_started_at=r.opened_at) then
     phase:='open';
     select coalesce(max(amount_cents)+r.increment_cents,r.opening_cents) into next_cents
       from soldkicks_auction_direct.accepted_bids where round_id=r.round_id;
     if next_cents>1000000 then phase:='closed'; next_cents:=null; end if;
   end if;
 end if;
 if p_actor<>p_host then
   select c.consent_id into consent from soldkicks_auction_direct.buyer_setup_consent c
     where c.room_id=p_room and c.round_id=p.round_id and c.account_id=p_account and c.buyer_id=p_actor
       and c.state='ready' and c.verified_at between p.created_at and t and c.session_id is not null
       and c.payment_method_id is not null and not exists (select 1 from soldkicks_auction_direct.buyer_setup_consent peer
         where peer.round_id=c.round_id and peer.buyer_id<>c.buyer_id and peer.state='ready' and
           (peer.session_id=c.session_id or peer.customer_id=c.customer_id or peer.payment_method_id=c.payment_method_id));
   card:=found;
   shipping:=card and public.soldkicks_auction_has_buyer_shipping(p_room,p.round_id,p_actor,consent);
   eligible:=phase in ('preparing','open');
 end if;
 response:=jsonb_build_object('roomId',p_room,'roundId',p.round_id,'state',phase,'serverNow',t,
   'startsAt',starts,'endsAt',ends,'nextCents',next_cents,'canBid',eligible,'readyToBid',eligible and card and shipping);
 if p_actor=p_host then
   return response||jsonb_build_object('readyCount',soldkicks_auction_direct.host_preparation_ready_count(p,t));
 end if;
 return response||jsonb_build_object('cardReady',card,'shippingReady',shipping);
end;
$view$;

-- Buyer supplies address only. Lock before resolving the current seller-scoped
-- verified consent; preserve the raw writer as a service-inaccessible primitive.
create function public.soldkicks_auction_save_actor_shipping(
 p_room uuid,p_round uuid,p_actor uuid,p_host uuid,p_account text,p_address jsonb
) returns boolean language plpgsql security definer set search_path='' as $save$
declare prep soldkicks_auction_direct.host_preparations; consent uuid;
begin
 if p_actor is null or p_actor=p_host or p_address is null or pg_column_size(p_address)>4096
   or not soldkicks_auction_direct.actor_room_matches(p_room,p_actor,p_host,p_account) then return false; end if;
 perform 1 from public.live_streams r where r.id=p_room and r.seller_id=p_host
   and r.status='live' and r.moderation_ended_at is null for share;
 if not found then return false; end if;
 select * into prep from soldkicks_auction_direct.host_preparations p where p.round_id=p_round and p.room_id=p_room
  and p.seller_id=p_host and p.seller_account=p_account and p.state='preparing' and p_actor in(p.buyer_a,p.buyer_b) for update;
 if not found or prep.prepare_until<=clock_timestamp() then return false; end if;
 select c.consent_id into consent from soldkicks_auction_direct.buyer_setup_consent c where c.round_id=p_round and c.room_id=p_room
   and c.buyer_id=p_actor and c.account_id=p_account and c.state='ready'
   and c.verified_at between prep.created_at and clock_timestamp() for update;
 if not found then return false; end if;
 return public.soldkicks_auction_save_buyer_shipping(p_room,p_round,p_actor,consent,p_address);
end;
$save$;
revoke all on function public.soldkicks_auction_has_buyer_shipping(uuid,uuid,uuid,uuid),
 public.soldkicks_auction_save_buyer_shipping(uuid,uuid,uuid,uuid,jsonb),
 public.soldkicks_auction_read_actor_view(uuid,uuid,uuid,text),
 public.soldkicks_auction_save_actor_shipping(uuid,uuid,uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_read_actor_view(uuid,uuid,uuid,text),
 public.soldkicks_auction_save_actor_shipping(uuid,uuid,uuid,uuid,text,jsonb) to service_role;
commit;
