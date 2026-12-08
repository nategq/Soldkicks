-- Dormant, production-pilot-only follow-on after #152. No data seeded.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
create table soldkicks_auction_direct.winner_auth_attempts(
 round_id uuid primary key references soldkicks_auction_direct.claims(round_id),
 claim_key uuid not null unique,
 intent_id text not null unique check(intent_id~'^pi_[A-Za-z0-9]{4,120}$'),
 request_key text not null unique check(request_key~'^soldkicks-win-auth-v1-[0-9a-f]{64}$'),
 created_at timestamptz not null,
 expires_at timestamptz not null check(expires_at=created_at+interval '10 hours')
);
alter table soldkicks_auction_direct.winner_auth_attempts enable row level security;
revoke all on soldkicks_auction_direct.winner_auth_attempts from public,anon,authenticated,service_role;

create function public.soldkicks_auction_read_winner_auth_claim(p_room uuid,p_round uuid,p_buyer uuid)
returns jsonb language sql stable security definer set search_path='' as $scope$
 select public.soldkicks_auction_read_exact_claim(c.round_id,c.claim_key)
 from soldkicks_auction_direct.claims c
 join soldkicks_auction_direct.due_rounds r on r.round_id=c.round_id and r.state='claimed'
 join soldkicks_auction_direct.host_rooms hr on hr.room_id=r.room_id
   and hr.seller_id=c.seller_id and hr.seller_account=c.seller_account and c.buyer_id in (hr.buyer_a,hr.buyer_b)
 join public.live_streams room on room.id=r.room_id and room.seller_id=c.seller_id and room.moderation_ended_at is null
 join public.soldkicks_live_direct_seller_pilot p on p.profile_id=c.seller_id and p.stripe_account_id=c.seller_account
   and p.consent_at is not null and p.consent_version='soldkicks-live-direct-onboarding-v1'
 join public.marketplace_profiles actor on actor.id=c.seller_id and actor.stripe_account_id is null
 join public.sneaker_listings item on item.id=r.listing_id and item.seller_id=c.seller_id
   and item.status='active' and item.listing_type='live_auction' and not item.is_official and not item.is_dropship
 join soldkicks_auction_direct.winner_stock_reservations s on s.round_id=c.round_id and s.claim_key=c.claim_key
   and s.room_id=r.room_id and s.listing_id=r.listing_id
 join soldkicks_auction_direct.order_shipping_snapshot a on a.round_id=c.round_id and a.claim_key=c.claim_key
   and a.buyer_id=c.buyer_id and a.bid_id=c.bid_id and a.consent_id=c.consent_id
 where r.room_id=p_room and c.round_id=p_round and c.buyer_id=p_buyer and c.state='charging' and c.stripe_intent is not null
   and c.seller_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid and c.seller_account='acct_1Uk6uMQ6vSdwFPCm'
   and public.marketplace_listing_allows_new_trade(r.listing_id,c.buyer_id) is true
   and public.marketplace_user_trade_restricted(c.buyer_id) is false
   and not exists(select 1 from soldkicks_auction_direct.terminal_handoffs h where h.round_id=c.round_id)
$scope$;

create function public.soldkicks_auction_reserve_winner_auth(p_room uuid,p_round uuid,p_buyer uuid,p_claim uuid,p_intent text,p_key text)
returns boolean language plpgsql security definer set search_path='' as $reserve$
declare a soldkicks_auction_direct.winner_auth_attempts%rowtype; c jsonb; t timestamptz;
begin
 if p_key is null or p_key!~'^soldkicks-win-auth-v1-[0-9a-f]{64}$' or p_claim is null or p_intent is null then return false; end if;
 -- Preserve stock-gate listing then claim lock order; re-read all eligibility
 -- and terminal evidence under the lock. Expired attempts cannot renew.
 perform 1 from public.sneaker_listings l join soldkicks_auction_direct.due_rounds r on r.listing_id=l.id
   join soldkicks_auction_direct.claims q on q.round_id=r.round_id
   where r.room_id=p_room and q.round_id=p_round and q.buyer_id=p_buyer and q.claim_key=p_claim and q.stripe_intent=p_intent
   for update of l;
 if not found then return false; end if;
 perform 1 from soldkicks_auction_direct.claims q where q.round_id=p_round for update;
 if not found then return false; end if;
 c:=public.soldkicks_auction_read_winner_auth_claim(p_room,p_round,p_buyer);
 if c->>'claimKey' is distinct from p_claim::text or c->>'intentId' is distinct from p_intent then return false; end if;
 t:=clock_timestamp();
 select * into a from soldkicks_auction_direct.winner_auth_attempts where round_id=p_round;
 if found then return a.claim_key=p_claim and a.intent_id=p_intent and a.request_key=p_key and a.expires_at>t; end if;
 insert into soldkicks_auction_direct.winner_auth_attempts values(p_round,p_claim,p_intent,p_key,t,t+interval '10 hours');
 return true;
exception when unique_violation then return false;
end;
$reserve$;
revoke all on function public.soldkicks_auction_read_winner_auth_claim(uuid,uuid,uuid),
 public.soldkicks_auction_reserve_winner_auth(uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_read_winner_auth_claim(uuid,uuid,uuid),
 public.soldkicks_auction_reserve_winner_auth(uuid,uuid,uuid,uuid,text,text) to service_role;
commit;
