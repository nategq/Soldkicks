-- Additive Batch 1 writer upgrade. Installs no public flag, cron, Stripe credential
-- or role access. Closed or running legacy rounds keep their original fixed timer.
-- The canonical winner worker still claims the immutable public price/buyer row.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';

alter table soldkicks_auction_direct.multi_live_rounds
  add column timer_mode text not null default 'legacy',
  add column duration_seconds integer not null default 300,
  add column extension_count integer not null default 0,
  drop constraint multi_live_rounds_check,
  add constraint multi_live_round_timer_policy check(
    ((timer_mode='legacy' and duration_seconds=300 and extension_count=0) or
     (timer_mode='sudden_death' and duration_seconds in (10,15,30,60) and extension_count=0) or
     (timer_mode='anti_snipe' and duration_seconds in (10,15,30,60) and extension_count between 0 and 10000))
    and closes_at=opened_at+make_interval(secs=>duration_seconds+5*extension_count)
  );

create table soldkicks_auction_direct.multi_live_round_policy(
 round_id uuid primary key references soldkicks_auction_direct.multi_seller_round_admissions_v1(round_id),
 timer_mode text not null check(timer_mode in ('sudden_death','anti_snipe')),
 duration_seconds integer not null check(duration_seconds in (10,15,30,60)),
 increment_cents integer not null check(increment_cents in (100,200,300,400,500))
);
create table soldkicks_auction_direct.multi_live_bid_requests(
 bid_id uuid primary key,
 round_id uuid not null references soldkicks_auction_direct.multi_live_rounds(round_id),
 buyer_id uuid not null,
 submitted_cents integer not null check(submitted_cents between 500 and 1000000),
 is_max boolean not null,
 priority bigint generated always as identity unique,
 foreign key(round_id,buyer_id) references soldkicks_auction_direct.multi_live_buyer_proofs(round_id,buyer_id)
);
create table soldkicks_auction_direct.multi_live_proxy_offers(
 round_id uuid not null references soldkicks_auction_direct.multi_live_rounds(round_id),
 buyer_id uuid not null,
 max_cents integer not null check(max_cents between 500 and 1000000),
 is_max boolean not null,
 priority bigint not null references soldkicks_auction_direct.multi_live_bid_requests(priority),
 primary key(round_id,buyer_id),
 foreign key(round_id,buyer_id) references soldkicks_auction_direct.multi_live_buyer_proofs(round_id,buyer_id)
);
create index multi_live_proxy_rank on soldkicks_auction_direct.multi_live_proxy_offers(round_id,max_cents desc,priority);
create table soldkicks_auction_direct.multi_live_timer_extensions(
 round_id uuid not null references soldkicks_auction_direct.multi_live_rounds(round_id),
 extension_no integer not null check(extension_no between 1 and 10000),
 bid_id uuid not null unique references soldkicks_auction_direct.multi_live_bids(bid_id),
 primary key(round_id,extension_no)
);
alter table soldkicks_auction_direct.multi_live_round_policy enable row level security;
alter table soldkicks_auction_direct.multi_live_bid_requests enable row level security;
alter table soldkicks_auction_direct.multi_live_proxy_offers enable row level security;
alter table soldkicks_auction_direct.multi_live_timer_extensions enable row level security;
revoke all on soldkicks_auction_direct.multi_live_round_policy,soldkicks_auction_direct.multi_live_bid_requests,
 soldkicks_auction_direct.multi_live_proxy_offers,soldkicks_auction_direct.multi_live_timer_extensions
 from public,anon,authenticated,service_role;
revoke all on sequence soldkicks_auction_direct.multi_live_bid_requests_priority_seq from public,anon,authenticated,service_role;

create trigger multi_live_round_policy_retain before update or delete on soldkicks_auction_direct.multi_live_round_policy
 for each row execute function soldkicks_auction_direct.multi_live_retain();
create trigger multi_live_bid_requests_retain before update or delete on soldkicks_auction_direct.multi_live_bid_requests
 for each row execute function soldkicks_auction_direct.multi_live_retain();
create trigger multi_live_timer_extensions_retain before update or delete on soldkicks_auction_direct.multi_live_timer_extensions
 for each row execute function soldkicks_auction_direct.multi_live_retain();

-- Only an accepted public bid in the final three seconds can extend the round.
-- Closing a round can still change state, but cannot change its clock or policy.
create or replace function soldkicks_auction_direct.multi_live_state_fence()
returns trigger language plpgsql set search_path='' as $f$
begin
 if tg_op='DELETE' then raise exception 'Retain independent auction history'; end if;
 if tg_table_name='multi_live_rounds' then
   if old.state='open' and new.state='open' and old.timer_mode='anti_snipe'
    and (to_jsonb(new)-array['closes_at','extension_count']) is not distinct from
        (to_jsonb(old)-array['closes_at','extension_count'])
    and new.extension_count=old.extension_count+1
    and new.closes_at=old.closes_at+interval '5 seconds'
    and exists(select 1 from soldkicks_auction_direct.multi_live_timer_extensions e
      join soldkicks_auction_direct.multi_live_bids b on b.bid_id=e.bid_id and b.round_id=e.round_id
      where e.round_id=old.round_id and e.extension_no=new.extension_count
        and b.accepted_at>=old.closes_at-interval '3 seconds' and b.accepted_at<old.closes_at)
   then return new; end if;
   if (to_jsonb(new)-'state') is distinct from (to_jsonb(old)-'state') or old.state<>'open'
      or new.state not in ('claimed','no_bid') then raise exception 'Independent round is immutable'; end if;
 elsif (to_jsonb(new)-array['intent_id','fee_cents']) is distinct from (to_jsonb(old)-array['intent_id','fee_cents']) or old.intent_id is not null
    or new.intent_id is null then raise exception 'Independent winner claim is immutable'; end if;
 return new;
end;
$f$;

create function public.soldkicks_auction_multi_live_browser_prepare_v2(p_room uuid,p_actor uuid,p_listing uuid,p_opening integer,
 p_timer_mode text,p_duration_seconds integer,p_increment_cents integer default 100)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare active_round uuid; prepared jsonb; new_round uuid; cfg soldkicks_auction_direct.multi_live_round_policy;
begin
 if p_timer_mode is null or p_timer_mode not in ('sudden_death','anti_snipe')
  or p_duration_seconds is null or p_duration_seconds not in (10,15,30,60)
  or p_increment_cents is null or p_increment_cents not in (100,200,300,400,500)
  or not soldkicks_auction_direct.multi_live_browser_enabled()
 then return null; end if;
 -- Serialize with the existing writer. An existing legacy preparation cannot
 -- be silently upgraded; cancel it through the normal seller flow first.
 perform 1 from public.live_streams where id=p_room and seller_id=p_actor and status='live'
  and pinned_listing_id is null and moderation_ended_at is null for update;
 if not found then return null; end if;
 select round_id into active_round from soldkicks_auction_direct.multi_seller_round_admissions_v1
  where room_id=p_room and retired_at is null;
 if active_round is not null then
  select * into cfg from soldkicks_auction_direct.multi_live_round_policy where round_id=active_round;
  if not found or row(cfg.timer_mode,cfg.duration_seconds,cfg.increment_cents)
    is distinct from row(p_timer_mode,p_duration_seconds,p_increment_cents) then return null; end if;
 end if;
 prepared:=public.soldkicks_auction_multi_live_browser_prepare(p_room,p_actor,p_listing,p_opening);
 if prepared is null then return null; end if;
 new_round:=(prepared->>'roundId')::uuid;
 if new_round is null or (active_round is not null and active_round<>new_round) then raise no_data_found; end if;
 if active_round is null then
  insert into soldkicks_auction_direct.multi_live_round_policy(round_id,timer_mode,duration_seconds,increment_cents)
   values(new_round,p_timer_mode,p_duration_seconds,p_increment_cents);
 end if;
 return prepared||jsonb_build_object('timerMode',p_timer_mode,'durationSeconds',p_duration_seconds,'incrementCents',p_increment_cents);
exception when no_data_found or unique_violation then return null;
end;
$f$;

create or replace function public.soldkicks_auction_multi_live_publish(p_actor uuid,p_room uuid,p_round uuid)
returns boolean language plpgsql security definer set search_path='' as $f$
declare a soldkicks_auction_direct.multi_seller_round_admissions_v1; t timestamptz; cfg soldkicks_auction_direct.multi_live_round_policy;
begin
 -- Intake cannot open until the actual signed terminal/disposition lane attests.
 if not soldkicks_auction_direct.multi_live_enabled()
   or public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
      is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
   or not soldkicks_auction_direct.multi_seller_verified(p_actor) then return false; end if;
 select * into a from soldkicks_auction_direct.multi_seller_round_admissions_v1
   where room_id=p_room and round_id=p_round and seller_id=p_actor and retired_at is null
     and expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 perform 1 from public.live_streams where id=a.room_id and seller_id=a.seller_id and status='live'
   and pinned_listing_id is null and moderation_ended_at is null for share;
 if not found then return false; end if;
 perform 1 from public.sneaker_listings where id=a.listing_id and seller_id=a.seller_id and status='queued'
   and listing_type='live_auction' and stream_id is null and not is_official and not is_dropship
   and moderated_at is null and live_moderated_at is null and not live_auto_payment for update;
 if not found then return false; end if;
 perform 1 from soldkicks_auction_direct.multi_seller_bindings where seller_id=a.seller_id and account_id=a.account_id
   and eligible and checked_at>clock_timestamp()-interval '5 minutes' for share;
 if not found or soldkicks_auction_direct.multi_seller_existing(p_actor,a.account_id)
  or not exists(select 1 from soldkicks_auction_direct.multi_live_buyer_proofs p where p.round_id=a.round_id
     and p.seller_account=a.account_id and soldkicks_auction_direct.multi_seller_verified(p.buyer_id))
  or exists(select 1 from soldkicks_auction_direct.host_rooms where room_id=a.room_id)
  or exists(select 1 from soldkicks_auction_direct.due_rounds where round_id=a.round_id or listing_id=a.listing_id)
  or exists(select 1 from soldkicks_auction_direct.winner_stock_reservations where listing_id=a.listing_id)
  or exists(select 1 from public.orders where listing_id=a.listing_id)
  or exists(select 1 from public.live_streams where pinned_listing_id=a.listing_id)
  or exists(select 1 from public.live_bid_holds where listing_id=a.listing_id and released_at is null)
   then return false; end if;
 select * into cfg from soldkicks_auction_direct.multi_live_round_policy where round_id=p_round;
 t:=clock_timestamp();
 insert into soldkicks_auction_direct.multi_live_rounds
  (round_id,room_id,listing_id,seller_id,seller_account,opening_cents,increment_cents,opened_at,closes_at,state,
   timer_mode,duration_seconds,extension_count)
  values(p_round,p_room,a.listing_id,a.seller_id,a.account_id,a.opening_cents,
   coalesce(cfg.increment_cents,a.increment_cents),t,t+make_interval(secs=>coalesce(cfg.duration_seconds,300)),'open',
   coalesce(cfg.timer_mode,'legacy'),coalesce(cfg.duration_seconds,300),0);
 insert into soldkicks_auction_direct.multi_live_stock_locks values(a.listing_id,p_round);
 return true;
exception when unique_violation then return false;
end;
$f$;

create function public.soldkicks_auction_multi_live_write_bid_v2(p_round uuid,p_buyer uuid,p_bid uuid,p_cents integer,p_max boolean)
returns boolean language plpgsql security definer set search_path='' as $f$
declare r soldkicks_auction_direct.multi_live_rounds; last_bid soldkicks_auction_direct.multi_live_bids;
 prior soldkicks_auction_direct.multi_live_bid_requests; own soldkicks_auction_direct.multi_live_proxy_offers;
 winner soldkicks_auction_direct.multi_live_proxy_offers; opponent_cents integer; public_cents integer;
 next_cents integer; priority_number bigint; accepted_at timestamptz;
begin
 if not soldkicks_auction_direct.multi_live_enabled() or not soldkicks_auction_direct.multi_seller_verified(p_buyer)
  or p_bid is null or p_max is null or p_cents is null or p_cents not between 500 and 1000000
 then return false; end if;
 -- This is also the worker's winner-claim lock. No client time is authoritative.
 select * into r from soldkicks_auction_direct.multi_live_rounds where round_id=p_round for update;
 if not found or r.seller_id=p_buyer then return false; end if;
 select * into prior from soldkicks_auction_direct.multi_live_bid_requests where bid_id=p_bid;
 if found then
  return row(prior.round_id,prior.buyer_id,prior.submitted_cents,prior.is_max)
    is not distinct from row(p_round,p_buyer,p_cents,p_max);
 end if;
 -- Preserve exact retries of bids recorded before migration. A generated public
 -- bid uses its actor request's key, so the private request is checked first.
 select * into last_bid from soldkicks_auction_direct.multi_live_bids where bid_id=p_bid;
 if found then return not p_max and last_bid.round_id=p_round and last_bid.buyer_id=p_buyer and last_bid.amount_cents=p_cents; end if;
 if r.state<>'open' or (r.timer_mode='legacy' and p_max)
  or not exists(select 1 from soldkicks_auction_direct.multi_live_buyer_proofs where round_id=p_round and buyer_id=p_buyer and seller_account=r.seller_account)
  or public.marketplace_listing_allows_new_trade(r.listing_id,p_buyer) is not true then return false; end if;
 select * into last_bid from soldkicks_auction_direct.multi_live_bids
  where round_id=p_round order by amount_cents desc,accepted_at,bid_id limit 1;
 next_cents:=coalesce(last_bid.amount_cents+r.increment_cents,r.opening_cents);
 accepted_at:=clock_timestamp();
 if accepted_at>=r.closes_at then return false; end if;
 if r.timer_mode='legacy' then
  if p_cents<next_cents then return false; end if;
  insert into soldkicks_auction_direct.multi_live_bids(bid_id,round_id,buyer_id,amount_cents,accepted_at)
   values(p_bid,p_round,p_buyer,p_cents,accepted_at);
  return true;
 end if;
 select * into own from soldkicks_auction_direct.multi_live_proxy_offers where round_id=p_round and buyer_id=p_buyer;
 if own.buyer_id is not null and p_cents<=own.max_cents then return false; end if;
 if last_bid.buyer_id=p_buyer then
  -- Raising your own ceiling is private and cannot push up your own price.
  if not p_max then return false; end if;
 elsif p_cents<next_cents then return false;
 end if;
 insert into soldkicks_auction_direct.multi_live_bid_requests(bid_id,round_id,buyer_id,submitted_cents,is_max)
  values(p_bid,p_round,p_buyer,p_cents,p_max) returning priority into priority_number;
 insert into soldkicks_auction_direct.multi_live_proxy_offers(round_id,buyer_id,max_cents,is_max,priority)
  values(p_round,p_buyer,p_cents,p_max,priority_number)
 on conflict(round_id,buyer_id) do update set max_cents=excluded.max_cents,is_max=excluded.is_max,priority=excluded.priority;
 if last_bid.buyer_id=p_buyer then return true; end if;
 select * into winner from soldkicks_auction_direct.multi_live_proxy_offers
  where round_id=p_round order by max_cents desc,priority limit 1;
 select max_cents into opponent_cents from soldkicks_auction_direct.multi_live_proxy_offers
  where round_id=p_round and buyer_id<>winner.buyer_id order by max_cents desc,priority limit 1;
 public_cents:=greatest(r.opening_cents,coalesce(last_bid.amount_cents,r.opening_cents),
   case when winner.buyer_id=p_buyer and not p_max then p_cents else r.opening_cents end,
   least(winner.max_cents,coalesce(opponent_cents+r.increment_cents,r.opening_cents)));
 if public_cents>winner.max_cents or
   (winner.buyer_id is distinct from last_bid.buyer_id and last_bid.bid_id is not null and public_cents<=last_bid.amount_cents)
 then raise check_violation; end if;
 if last_bid.bid_id is null or public_cents>last_bid.amount_cents then
  insert into soldkicks_auction_direct.multi_live_bids(bid_id,round_id,buyer_id,amount_cents,accepted_at)
   values(p_bid,p_round,winner.buyer_id,public_cents,accepted_at);
  -- The first bid qualifies, as does an accepted competitive bid, but a
  -- private-only ceiling update cannot pad the clock. Request replay exits above.
  if r.timer_mode='anti_snipe' and accepted_at>=r.closes_at-interval '3 seconds' then
   insert into soldkicks_auction_direct.multi_live_timer_extensions(round_id,extension_no,bid_id)
    values(p_round,r.extension_count+1,p_bid);
   update soldkicks_auction_direct.multi_live_rounds set
    closes_at=closes_at+interval '5 seconds', extension_count=extension_count+1 where round_id=p_round;
  end if;
 end if;
 return true;
exception when unique_violation or not_null_violation or check_violation then return false;
end;
$f$;

-- Older deploys and manual callers cannot bypass an existing max bid or the clock.
create or replace function public.soldkicks_auction_multi_live_write_bid(p_round uuid,p_buyer uuid,p_bid uuid,p_cents integer)
returns boolean language sql security definer set search_path='' as $f$
 select public.soldkicks_auction_multi_live_write_bid_v2(p_round,p_buyer,p_bid,p_cents,false)
$f$;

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
 where r.id=p_room and public.soldkicks_auction_multi_live_browser_room(p_room)
   and (r.status='live' or (r.status='ended' and (w.state='claimed' or d.outcome='paid') and
      exists(select 1 from soldkicks_auction_direct.multi_live_claims winner where winner.round_id=a.round_id and winner.buyer_id=p_actor)))
   and r.moderation_ended_at is null and r.pinned_listing_id is null
   and soldkicks_auction_direct.multi_live_browser_enabled()
   and soldkicks_auction_direct.multi_seller_verified(p_actor)
   and soldkicks_auction_direct.multi_seller_verified(r.seller_id)
   and not soldkicks_auction_direct.multi_seller_existing(r.seller_id,b.account_id)
   and (w.round_id is not null or b.eligible)
$f$;

revoke all on function public.soldkicks_auction_multi_live_browser_prepare_v2(uuid,uuid,uuid,integer,text,integer,integer),
 public.soldkicks_auction_multi_live_write_bid_v2(uuid,uuid,uuid,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_live_browser_prepare_v2(uuid,uuid,uuid,integer,text,integer,integer),
 public.soldkicks_auction_multi_live_write_bid_v2(uuid,uuid,uuid,integer,boolean) to service_role;
notify pgrst,'reload schema';
commit;
