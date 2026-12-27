-- Dormant exact winner 3DS write lane, after independent writer and terminal.
-- Does not enable the runtime, authorize payout, mark paid, release or relist.
-- Setup-only bidding: the winner needs a buyer proof (verified account, saved
-- card, shipping), never a $10 entry hold, so no entry_proofs join below.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
create table soldkicks_auction_direct.multi_live_winner_auth_leases(
 round_id uuid primary key references soldkicks_auction_direct.multi_live_claims(round_id),
 claim_key uuid not null unique,
 buyer_id uuid not null,
 intent_id text not null unique check(intent_id~'^pi_[A-Za-z0-9]{4,120}$'),
 account_id text not null,
 method_id text not null,
 request_key text not null unique check(request_key~'^soldkicks-win-auth-v1-[0-9a-f]{64}$'),
 created_at timestamptz not null,
 expires_at timestamptz not null check(expires_at=created_at+interval '10 hours')
);
create table soldkicks_auction_direct.multi_live_winner_auth_observations(
 round_id uuid not null references soldkicks_auction_direct.multi_live_winner_auth_leases(round_id),
 provider_status text not null check(provider_status in ('processing','succeeded')),
 received_cents integer not null,
 observed_at timestamptz not null default clock_timestamp(),
 primary key(round_id,provider_status)
);
alter table soldkicks_auction_direct.multi_live_winner_auth_leases enable row level security;
alter table soldkicks_auction_direct.multi_live_winner_auth_observations enable row level security;
revoke all on soldkicks_auction_direct.multi_live_winner_auth_leases,
 soldkicks_auction_direct.multi_live_winner_auth_observations from public,anon,authenticated,service_role;
create trigger multi_live_auth_lease_retain before update or delete on soldkicks_auction_direct.multi_live_winner_auth_leases
 for each row execute function soldkicks_auction_direct.multi_live_retain();
create trigger multi_live_auth_observation_retain before update or delete on soldkicks_auction_direct.multi_live_winner_auth_observations
 for each row execute function soldkicks_auction_direct.multi_live_retain();

-- Signed-in actor is supplied only by the trusted service. Never a client-side
-- RPC: provider customer, card and intent must not be returned to a browser.
create function public.soldkicks_auction_multi_live_read_winner_auth_claim(p_room uuid,p_round uuid,p_buyer uuid)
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

-- Purpose is separate from admissions. No flags or key flow added here.
create function soldkicks_auction_direct.multi_live_auth_attested()
returns boolean language sql stable set search_path='' as $f$
 select public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','winner_auth')
      is not distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','winner_auth')
$f$;
revoke all on function soldkicks_auction_direct.multi_live_auth_attested() from public,anon,authenticated,service_role;

create function public.soldkicks_auction_multi_live_reserve_winner_auth(
 p_room uuid,p_round uuid,p_buyer uuid,p_claim uuid,p_intent text,p_key text
) returns boolean language plpgsql security definer set search_path='' as $f$
declare c jsonb; a soldkicks_auction_direct.multi_live_winner_auth_leases; t timestamptz; exact_key text;
begin
 if not soldkicks_auction_direct.multi_live_auth_attested() then return false; end if;
 -- Same round lock taken first by the terminal writer. Once the signed event
 -- commits, no new reservation can be written for that payment even on replay.
 perform 1 from soldkicks_auction_direct.multi_live_rounds r
  where r.room_id=p_room and r.round_id=p_round and r.state='claimed' for update;
 if not found then return false; end if;
 perform 1 from soldkicks_auction_direct.multi_live_claims q
  where q.round_id=p_round and q.claim_key=p_claim and q.buyer_id=p_buyer and q.intent_id=p_intent for update;
 if not found then return false; end if;
 c:=public.soldkicks_auction_multi_live_read_winner_auth_claim(p_room,p_round,p_buyer);
 if c is null or exists(select 1 from soldkicks_auction_direct.multi_live_winner_auth_observations where round_id=p_round)
  or c->>'intentId' is distinct from p_intent or c->>'claimKey' is distinct from p_claim::text
  or not exists(select 1 from soldkicks_auction_direct.multi_live_attempts
      where round_id=p_round and lane='confirm' and intent_id=p_intent) then return false; end if;
 exact_key:='soldkicks-win-auth-v1-'||encode(sha256(convert_to(concat_ws(':',p_round,p_claim,p_intent,
    c->>'sellerAccount',c->>'paymentMethodId'),'UTF8')),'hex');
 if p_key is distinct from exact_key then return false; end if;
 t:=clock_timestamp();
 insert into soldkicks_auction_direct.multi_live_winner_auth_leases
  values(p_round,p_claim,p_buyer,p_intent,c->>'sellerAccount',c->>'paymentMethodId',p_key,t,t+interval '10 hours')
 on conflict(round_id) do nothing;
 select * into a from soldkicks_auction_direct.multi_live_winner_auth_leases where round_id=p_round;
 return row(a.claim_key,a.buyer_id,a.intent_id,a.account_id,a.method_id,a.request_key)
     is not distinct from row(p_claim,p_buyer,p_intent,c->>'sellerAccount',c->>'paymentMethodId',p_key)
     and a.expires_at>clock_timestamp();
exception when unique_violation then return false;
end;
$f$;

-- Trusted fresh Stripe observation, never browser input. This is an audit
-- observation only; even succeeded cannot create a paid order in this RPC.
create function public.soldkicks_auction_multi_live_complete_winner_auth(
 p_room uuid,p_round uuid,p_buyer uuid,p_claim uuid,p_intent text,p_key text,p_account text,p_method text,
 p_livemode boolean,p_status text,p_received integer,p_capturable integer
) returns boolean language plpgsql security definer set search_path='' as $f$
declare c jsonb; amount integer;
begin
 if not soldkicks_auction_direct.multi_live_auth_attested() or p_livemode is not true or p_capturable is distinct from 0
  or p_status is null or p_status not in ('processing','succeeded') or p_received is null then return false; end if;
 perform 1 from soldkicks_auction_direct.multi_live_rounds
  where room_id=p_room and round_id=p_round and state='claimed' for update;
 if not found then return false; end if;
 c:=public.soldkicks_auction_multi_live_read_winner_auth_claim(p_room,p_round,p_buyer);
 if c is null or row(c->>'claimKey',c->>'intentId',c->>'sellerAccount',c->>'paymentMethodId')
  is distinct from row(p_claim::text,p_intent,p_account,p_method) then return false; end if;
 amount:=(c->>'amountCents')::integer;
 if (p_status='succeeded' and p_received<>amount) or (p_status='processing' and p_received<>0) then return false; end if;
 if not exists(select 1 from soldkicks_auction_direct.multi_live_winner_auth_leases a where a.round_id=p_round
    and row(a.claim_key,a.buyer_id,a.intent_id,a.request_key,a.account_id,a.method_id)
      =row(p_claim,p_buyer,p_intent,p_key,p_account,p_method)) then return false; end if;
 if p_status='processing' and exists(select 1 from soldkicks_auction_direct.multi_live_winner_auth_observations
    where round_id=p_round and provider_status='succeeded') then return false; end if;
 insert into soldkicks_auction_direct.multi_live_winner_auth_observations(round_id,provider_status,received_cents)
  values(p_round,p_status,p_received) on conflict(round_id,provider_status) do nothing;
 return exists(select 1 from soldkicks_auction_direct.multi_live_winner_auth_observations
   where round_id=p_round and provider_status=p_status and received_cents=p_received);
end;
$f$;
revoke all on function public.soldkicks_auction_multi_live_read_winner_auth_claim(uuid,uuid,uuid),
 public.soldkicks_auction_multi_live_reserve_winner_auth(uuid,uuid,uuid,uuid,text,text),
 public.soldkicks_auction_multi_live_complete_winner_auth(uuid,uuid,uuid,uuid,text,text,text,text,boolean,text,integer,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_live_read_winner_auth_claim(uuid,uuid,uuid),
 public.soldkicks_auction_multi_live_reserve_winner_auth(uuid,uuid,uuid,uuid,text,text),
 public.soldkicks_auction_multi_live_complete_winner_auth(uuid,uuid,uuid,uuid,text,text,text,text,boolean,text,integer,integer)
 to service_role;
commit;
