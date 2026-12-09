-- Sandbox-only Batch 1 parity. Apply inside a transaction after independently checking the project ref and exact protected Preview origin.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';
do $guard$
begin
 if current_setting('soldkicks.multi_seller_sandbox_install_scope',true)
      is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:multi-seller-auctions-v1'
   or to_regnamespace('soldkicks_auction_direct') is not null
   or public.soldkicks_auction_multi_test_assert_scope('acct_1UhOA1LgC2aFSiLC',
      current_setting('soldkicks.multi_seller_sandbox_origin',true)) is null
 then raise exception 'Not the bound SoldKicks auction Sandbox'; end if;
end;
$guard$;

alter table soldkicks_auction_multi_test.due_rounds
 add column timer_mode text not null default 'legacy',
 add column duration_seconds integer not null default 300,
 add column extension_count integer not null default 0,
 add constraint sandbox_bid_timer_policy check(
  (timer_mode='legacy' and duration_seconds=300 and extension_count=0)
  or (timer_mode='sudden_death' and duration_seconds in (10,15,30,60) and extension_count=0
      and closes_at=opened_at+make_interval(secs=>duration_seconds))
  or (timer_mode='anti_snipe' and duration_seconds in (10,15,30,60) and extension_count between 0 and 10000
      and closes_at=opened_at+make_interval(secs=>duration_seconds+5*extension_count)));

create table soldkicks_auction_multi_test.round_bid_policy(
 round_id uuid primary key references soldkicks_auction_multi_test.host_preparations(round_id),
 timer_mode text not null check(timer_mode in ('sudden_death','anti_snipe')),
 duration_seconds int not null check(duration_seconds in (10,15,30,60)),
 increment_cents int not null check(increment_cents in (100,200,300,400,500)));
create table soldkicks_auction_multi_test.proxy_bid_requests(
 bid_id uuid primary key,
 round_id uuid not null references soldkicks_auction_multi_test.due_rounds(round_id),
 buyer_id uuid not null,consent_id uuid not null,
 submitted_cents int not null check(submitted_cents between 500 and 1000000),
 is_max boolean not null,priority bigint generated always as identity unique,
 foreign key(round_id,buyer_id,consent_id)
 references soldkicks_auction_multi_test.buyer_setup_consent(round_id,buyer_id,consent_id));
create table soldkicks_auction_multi_test.proxy_offers(
 round_id uuid not null references soldkicks_auction_multi_test.due_rounds(round_id),
 buyer_id uuid not null,consent_id uuid not null,
 max_cents int not null check(max_cents between 500 and 1000000),
 is_max boolean not null,priority bigint not null references soldkicks_auction_multi_test.proxy_bid_requests(priority),
 primary key(round_id,buyer_id),
 foreign key(round_id,buyer_id,consent_id)
 references soldkicks_auction_multi_test.buyer_setup_consent(round_id,buyer_id,consent_id));
create index sandbox_proxy_rank on soldkicks_auction_multi_test.proxy_offers(round_id,max_cents desc,priority);
create table soldkicks_auction_multi_test.timer_extensions(
 round_id uuid not null references soldkicks_auction_multi_test.due_rounds(round_id),
 extension_no int not null check(extension_no between 1 and 10000),
 bid_id uuid not null unique references soldkicks_auction_multi_test.accepted_bids(bid_id),
 primary key(round_id,extension_no));
alter table soldkicks_auction_multi_test.round_bid_policy enable row level security;
alter table soldkicks_auction_multi_test.proxy_bid_requests enable row level security;
alter table soldkicks_auction_multi_test.proxy_offers enable row level security;
alter table soldkicks_auction_multi_test.timer_extensions enable row level security;
revoke all on soldkicks_auction_multi_test.round_bid_policy,soldkicks_auction_multi_test.proxy_bid_requests,
 soldkicks_auction_multi_test.proxy_offers,soldkicks_auction_multi_test.timer_extensions from public,anon,authenticated,service_role;
revoke all on sequence soldkicks_auction_multi_test.proxy_bid_requests_priority_seq from public,anon,authenticated,service_role;

create function soldkicks_auction_multi_test.retain_proxy_evidence()
returns trigger language plpgsql set search_path='' as $f$
begin raise exception 'Retain Sandbox proxy evidence'; end;
$f$;
create trigger sandbox_keep_bid_policy before update or delete on soldkicks_auction_multi_test.round_bid_policy
 for each row execute function soldkicks_auction_multi_test.retain_proxy_evidence();
create trigger sandbox_keep_proxy_requests before update or delete on soldkicks_auction_multi_test.proxy_bid_requests
 for each row execute function soldkicks_auction_multi_test.retain_proxy_evidence();
create trigger sandbox_keep_timer_extensions before update or delete on soldkicks_auction_multi_test.timer_extensions
 for each row execute function soldkicks_auction_multi_test.retain_proxy_evidence();
create or replace function public.soldkicks_auction_multi_test_pilot_host(
 p_operation text,p_actor uuid,p_account text,p_room uuid,
 p_round uuid default null,p_listing uuid default null,p_opening int default null,
 p_buyer_a uuid default null,p_buyer_b uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $host$
declare cfg soldkicks_auction_multi_test.round_bid_policy; room soldkicks_auction_multi_test.live_streams%rowtype;
 h soldkicks_auction_multi_test.host_rooms%rowtype;
 prep soldkicks_auction_multi_test.host_preparations%rowtype;
 item soldkicks_auction_multi_test.sneaker_listings%rowtype;
 t timestamptz; opens timestamptz; closes timestamptz; n int; fence_ready boolean;
begin
 if p_operation is null or p_operation not in ('open_broadcast','prepare','start','cancel','end_broadcast','status') or
    p_actor is null or p_account is null or p_room is null then return jsonb_build_object('state','unavailable'); end if;
 perform 1 from soldkicks_auction_multi_test.marketplace_profiles s where s.id=p_actor and s.stripe_account_id is null for update;
 if not found or exists(select 1 from soldkicks_auction_multi_test.sneaker_listings x where x.seller_id=p_actor and x.is_official is true)
   then return jsonb_build_object('state','unavailable'); end if;
 perform 1 from soldkicks_auction_multi_test.soldkicks_live_direct_seller_pilot e where e.profile_id=p_actor
   and e.stripe_account_id=p_account and e.consent_version='soldkicks-live-direct-onboarding-v1' for share;
 if not found then return jsonb_build_object('state','unavailable'); end if;
 -- Let the same ordinary restriction check protect admissions, while allowing
 -- an already suspended owner to close/cancel an unstarted own pilot room.
 if p_operation in ('open_broadcast','prepare','start') then
   perform soldkicks_auction_multi_test.ensure_marketplace_live_access(p_actor);
   if soldkicks_auction_multi_test.marketplace_user_trade_restricted(p_actor) is distinct from false then
     return jsonb_build_object('state','unavailable'); end if;
 end if;
 select * into room from soldkicks_auction_multi_test.live_streams where id=p_room and seller_id=p_actor for update;
 if not found then return jsonb_build_object('state','unavailable'); end if;
 select * into h from soldkicks_auction_multi_test.host_rooms where room_id=p_room;
 if p_operation='open_broadcast' then
   if p_round is not null or p_listing is not null or p_opening is not null or
      room.status not in ('preparing','live') or room.moderation_ended_at is not null or room.pinned_listing_id is not null or
      p_buyer_a is null or p_buyer_b is null or p_buyer_a=p_buyer_b or p_actor in (p_buyer_a,p_buyer_b)
     then return jsonb_build_object('state','unavailable'); end if;
   if h.room_id is null then
      if room.status<>'preparing' then return jsonb_build_object('state','unavailable'); end if;
      insert into soldkicks_auction_multi_test.host_rooms values(p_room,p_actor,p_account,p_buyer_a,p_buyer_b);
   elsif row(h.seller_id,h.seller_account,h.buyer_a,h.buyer_b) is distinct from row(p_actor,p_account,p_buyer_a,p_buyer_b) then
      return jsonb_build_object('state','unavailable');
   end if;
   update soldkicks_auction_multi_test.live_streams set status='live' where id=p_room;
   return jsonb_build_object('state','live','roomId',p_room);
 end if;
 if h.room_id is null or row(h.seller_id,h.seller_account) is distinct from row(p_actor,p_account)
   or p_buyer_a is not null or p_buyer_b is not null then return jsonb_build_object('state','unavailable'); end if;
 if p_operation<>'end_broadcast' and (room.status<>'live' or room.moderation_ended_at is not null)
   then return jsonb_build_object('state','unavailable'); end if;
 if p_operation='status' then
   if p_round is not null or p_listing is not null or p_opening is not null then return jsonb_build_object('state','unavailable'); end if;
   select * into prep from soldkicks_auction_multi_test.host_preparations where room_id=p_room and state='preparing' for share;
   if found then
     t:=clock_timestamp();
     return jsonb_build_object('state',case when t>=prep.prepare_until then 'preparation_expired' else 'preparing' end,
       'roomId',p_room,'roundId',prep.round_id,'listingId',prep.listing_id,'openingBidCents',prep.opening_cents,
       'readyCount',soldkicks_auction_multi_test.host_preparation_ready_count(prep,t),'requiredCount',2);
   end if;
   return coalesce((select jsonb_build_object('state',state,'roomId',room_id,'roundId',round_id,'listingId',listing_id,
     'openedAt',opened_at,'closesAt',closes_at) from soldkicks_auction_multi_test.due_rounds
     where room_id=p_room and state in ('open','claimed') limit 1),jsonb_build_object('state','live','roomId',p_room));
 end if;
 if p_operation='end_broadcast' then
   if p_round is not null or p_listing is not null or p_opening is not null then return jsonb_build_object('state','unavailable'); end if;
   if exists(select 1 from soldkicks_auction_multi_test.due_rounds r where r.room_id=p_room and r.state in ('open','claimed'))
     or room.pinned_listing_id is not null then return jsonb_build_object('state','auction_in_progress'); end if;
   update soldkicks_auction_multi_test.host_preparations set state='canceled'
     where room_id=p_room and state='preparing';
   update soldkicks_auction_multi_test.live_streams set status='ended' where id=p_room and status in ('preparing','live');
   return jsonb_build_object('state','ended','roomId',p_room);
 end if;
 if p_operation='prepare' then
   if p_round is not null or p_listing is null or p_opening is null or p_opening not between 500 and 1000000
     or room.pinned_listing_id is not null
     or exists(select 1 from soldkicks_auction_multi_test.due_rounds r where r.room_id=p_room and r.state in ('open','claimed'))
     then return jsonb_build_object('state','unavailable'); end if;
   select * into prep from soldkicks_auction_multi_test.host_preparations where room_id=p_room and state='preparing' for update;
   if found then
     if row(prep.listing_id,prep.opening_cents) is distinct from row(p_listing,p_opening) or clock_timestamp()>=prep.prepare_until
       then return jsonb_build_object('state','existing_preparation','roundId',prep.round_id); end if;
     return jsonb_build_object('state','preparing','roundId',prep.round_id);
   end if;
 else
   if p_round is null or p_listing is not null or p_opening is not null then return jsonb_build_object('state','unavailable'); end if;
   select * into prep from soldkicks_auction_multi_test.host_preparations where round_id=p_round and room_id=p_room for update;
   if not found then return jsonb_build_object('state','unavailable'); end if;
   if p_operation='cancel' then
     if prep.state='published' then return jsonb_build_object('state','auction_in_progress'); end if;
     if prep.state='preparing' then update soldkicks_auction_multi_test.host_preparations set state='canceled' where round_id=p_round; end if;
     return jsonb_build_object('state','canceled','roundId',p_round); -- Listing has never left queue.
   end if;
   if prep.state='published' then
     return (select jsonb_build_object('state',state,'roundId',round_id,'openedAt',opened_at,'closesAt',closes_at)
       from soldkicks_auction_multi_test.due_rounds where round_id=p_round);
   end if;
   if prep.state<>'preparing' or room.pinned_listing_id is not null then return jsonb_build_object('state','unavailable'); end if;
 end if;
 select * into item from soldkicks_auction_multi_test.sneaker_listings where id=coalesce(p_listing,prep.listing_id)
   and seller_id=p_actor and listing_type='live_auction' and status='queued' and stream_id is null
   and is_official is false and is_dropship is false and product_category='sneakers'
   and moderated_at is null and live_moderated_at is null and coalesce(cardinality(photo_urls),0)>0 for update;
 if not found
   or exists(select 1 from soldkicks_auction_multi_test.orders o where o.listing_id=item.id)
   or exists(select 1 from soldkicks_auction_multi_test.live_bid_holds w where w.listing_id=item.id and w.released_at is null)
   or exists(select 1 from soldkicks_auction_multi_test.due_rounds r where r.listing_id=item.id and r.state in ('open','claimed'))
   then return jsonb_build_object('state','unavailable'); end if;
 t:=clock_timestamp();
 if p_operation='prepare' then
   insert into soldkicks_auction_multi_test.host_preparations(room_id,listing_id,seller_id,seller_account,buyer_a,buyer_b,
     opening_cents,created_at,prepare_until)
     values(p_room,item.id,p_actor,p_account,h.buyer_a,h.buyer_b,p_opening,t,t+interval '15 minutes')
     returning * into prep;
   return jsonb_build_object('state','preparing','roundId',prep.round_id);
 end if;
 if t>=prep.prepare_until then return jsonb_build_object('state','preparation_expired'); end if;
 n:=soldkicks_auction_multi_test.host_preparation_ready_count(prep,t);
 if n<>2 then return jsonb_build_object('state','awaiting_buyers','requiredCount',2); end if;
 -- Existing legacy DB routines must never reach a published canonical room.
 -- A separately reviewed migration must provide a fixed, verified fence
 -- attestation function; absent or disabled must keep this writer dormant.
 if to_regprocedure('soldkicks_auction_multi_test.host_legacy_fences_ready()') is null
   then return jsonb_build_object('state','unavailable'); end if;
 execute 'select soldkicks_auction_multi_test.host_legacy_fences_ready()' into fence_ready;
 if fence_ready is distinct from true then return jsonb_build_object('state','unavailable'); end if;
 select * into cfg from soldkicks_auction_multi_test.round_bid_policy where round_id=prep.round_id;
 opens:=clock_timestamp(); closes:=opens+make_interval(secs=>coalesce(cfg.duration_seconds,300));
 if opens>=prep.prepare_until then return jsonb_build_object('state','preparation_expired'); end if;
 insert into soldkicks_auction_multi_test.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,
   opened_at,closes_at,state,opening_cents,increment_cents,timer_mode,duration_seconds)
   values(p_round,p_room,item.id,p_actor,p_account,opens,closes,'open',prep.opening_cents,coalesce(cfg.increment_cents,100),coalesce(cfg.timer_mode,'legacy'),coalesce(cfg.duration_seconds,300));
 update soldkicks_auction_multi_test.sneaker_listings set stream_id=p_room,status='active',live_auto_payment=false,
   ends_at=closes,live_round_started_at=opens,price_cents=prep.opening_cents where id=item.id;
 update soldkicks_auction_multi_test.live_streams set pinned_listing_id=item.id where id=p_room;
 update soldkicks_auction_multi_test.host_preparations set state='published' where round_id=p_round;
 return jsonb_build_object('state','open','roundId',p_round,'openedAt',opens,'closesAt',closes);
exception when unique_violation or foreign_key_violation then return jsonb_build_object('state','unavailable');
end;
$host$;

create or replace function soldkicks_auction_multi_test.fence_due_round()
returns trigger language plpgsql set search_path='' as $f$
begin
 if tg_op='DELETE' then raise exception 'Auction round must be retained'; end if;
 if old.state='open' and new.state='open' and old.timer_mode='anti_snipe'
  and (to_jsonb(new)-array['closes_at','extension_count']) is not distinct from (to_jsonb(old)-array['closes_at','extension_count'])
  and new.extension_count=old.extension_count+1 and new.closes_at=old.closes_at+interval '5 seconds'
  and exists(select 1 from soldkicks_auction_multi_test.timer_extensions e
    join soldkicks_auction_multi_test.accepted_bids b using (round_id,bid_id)
    where e.round_id=old.round_id and e.extension_no=new.extension_count
      and b.accepted_at>=old.closes_at-interval '3 seconds' and b.accepted_at<old.closes_at)
 then return new; end if;
 if (to_jsonb(new)-'state') is distinct from (to_jsonb(old)-'state')
 then raise exception 'Auction round cannot change'; end if;
 if old.state='open' and new.state in ('claimed','no_bid','canceled') then return new; end if;
 if old.state='claimed' and exists(select 1 from soldkicks_auction_multi_test.terminal_releases
  where round_id=old.round_id and (
   (new.state='paid_terminal' and release_action='paid_room_slot') or
   (new.state='zero_capture_terminal' and release_action='zero_capture_requeued'))) then return new; end if;
 raise exception 'Auction round cannot change';
end;
$f$;

create or replace function soldkicks_auction_multi_test.check_new_winner_source()
returns trigger language plpgsql set search_path='' as $f$
declare r soldkicks_auction_multi_test.due_rounds; t timestamptz; last_cents integer;
begin
 if tg_op<>'INSERT' then raise exception 'Auction evidence is immutable'; end if;
 select * into r from soldkicks_auction_multi_test.due_rounds where round_id=new.round_id for update;
 t:=clock_timestamp();
 if not found or r.state<>'open' or t<r.opened_at or t>=r.closes_at or new.buyer_id=r.seller_id then
  raise exception 'Auction does not accept evidence'; end if;
 if tg_table_name='entry_evidence' then
  if new.seller_account<>r.seller_account or new.checked_at<r.opened_at or new.checked_at>t then
   raise exception 'Auction entry is out of scope'; end if;
 else
  new.accepted_at:=t;
  select max(amount_cents) into last_cents from soldkicks_auction_multi_test.accepted_bids where round_id=r.round_id;
  if new.amount_cents<r.opening_cents or (last_cents is not null and new.amount_cents<=last_cents)
    or (r.timer_mode='legacy' and new.amount_cents<coalesce(last_cents+r.increment_cents,r.opening_cents))
  then raise exception 'Bid does not raise the visible price'; end if;
  if r.timer_mode<>'legacy' and not exists(select 1 from soldkicks_auction_multi_test.proxy_bid_requests req
     join soldkicks_auction_multi_test.proxy_offers offer on offer.round_id=req.round_id
     where req.bid_id=new.bid_id and req.round_id=r.round_id and offer.buyer_id=new.buyer_id
       and offer.consent_id=new.consent_id and new.amount_cents<=offer.max_cents)
  then raise exception 'Bid has no private proxy ledger evidence'; end if;
 end if;
 return new;
end;
$f$;

create function public.soldkicks_auction_multi_test_browser_draft_enhanced(
 p_platform text,p_origin text,p_room uuid,p_actor uuid,p_action text,p_round uuid,p_listing uuid,p_opening int,
 p_timer_mode text,p_duration_seconds int,p_increment_cents int
) returns jsonb language plpgsql security definer set search_path='' as $f$
declare active_round uuid; cfg soldkicks_auction_multi_test.round_bid_policy; v jsonb; new_round uuid;
begin
 if p_action in ('start','cancel') and p_timer_mode is null and p_duration_seconds is null and p_increment_cents is null then
  return public.soldkicks_auction_multi_test_browser_draft(p_platform,p_origin,p_room,p_actor,p_action,p_round,p_listing,p_opening);
 end if;
 if p_action is distinct from 'prepare' or p_timer_mode is null or p_timer_mode not in ('sudden_death','anti_snipe')
   or p_duration_seconds is null or p_duration_seconds not in (10,15,30,60)
   or p_increment_cents is null or p_increment_cents not in (100,200,300,400,500)
   or public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin) is null then return null; end if;
 perform 1 from soldkicks_auction_multi_test.live_streams where id=p_room and seller_id=p_actor and status='live'
   and pinned_listing_id is null and moderation_ended_at is null for update;
 if not found then return null; end if;
 select round_id into active_round from soldkicks_auction_multi_test.host_preparations where room_id=p_room and state='preparing';
 if active_round is not null then
  select * into cfg from soldkicks_auction_multi_test.round_bid_policy where round_id=active_round;
  if not found or row(cfg.timer_mode,cfg.duration_seconds,cfg.increment_cents)
    is distinct from row(p_timer_mode,p_duration_seconds,p_increment_cents) then return null; end if;
 end if;
 v:=public.soldkicks_auction_multi_test_browser_draft(p_platform,p_origin,p_room,p_actor,p_action,p_round,p_listing,p_opening);
 if v is null or v->>'state' <> 'preparing' then return null; end if;
 new_round:=(v->>'roundId')::uuid;
 if new_round is null or (active_round is not null and active_round<>new_round) then raise no_data_found; end if;
 if active_round is null then
  insert into soldkicks_auction_multi_test.round_bid_policy values(new_round,p_timer_mode,p_duration_seconds,p_increment_cents);
 end if;
 return v;
exception when no_data_found or unique_violation then return null;
end;
$f$;

create function soldkicks_auction_multi_test.write_proxy_bid(
 p_round uuid,p_buyer uuid,p_bid uuid,p_amount integer,p_max boolean
) returns jsonb language plpgsql security definer set search_path='' as $f$
declare r soldkicks_auction_multi_test.due_rounds;
 c soldkicks_auction_multi_test.buyer_setup_consent;
 prior soldkicks_auction_multi_test.proxy_bid_requests;
 own soldkicks_auction_multi_test.proxy_offers;
 winner soldkicks_auction_multi_test.proxy_offers;
 last_bid soldkicks_auction_multi_test.accepted_bids;
 public_bid soldkicks_auction_multi_test.accepted_bids;
 t timestamptz; priority_number bigint; opponent integer; next_cents integer; price integer;
begin
 if p_buyer is null or p_bid is null or p_amount is null or p_amount not between 50 and 1000000 then
  return jsonb_build_object('outcome','unavailable'); end if;
 select * into r from soldkicks_auction_multi_test.due_rounds where round_id=p_round for update;
 if not found or p_buyer=r.seller_id then return jsonb_build_object('outcome','unavailable'); end if;
 select * into prior from soldkicks_auction_multi_test.proxy_bid_requests where bid_id=p_bid;
 if found then
  if row(prior.round_id,prior.buyer_id,prior.submitted_cents,prior.is_max)
    is distinct from row(p_round,p_buyer,p_amount,p_max) then return jsonb_build_object('outcome','conflict'); end if;
  return jsonb_build_object('outcome','accepted','bidId',p_bid,'amountCents',p_amount);
 end if;
 select * into last_bid from soldkicks_auction_multi_test.accepted_bids where bid_id=p_bid;
 if found then
  if p_max or row(last_bid.round_id,last_bid.buyer_id,last_bid.amount_cents) is distinct from row(p_round,p_buyer,p_amount)
   then return jsonb_build_object('outcome','conflict'); end if;
  return jsonb_build_object('outcome','accepted','bidId',p_bid,'amountCents',p_amount);
 end if;
 t:=clock_timestamp();
 if r.state<>'open' or t<r.opened_at or t>=r.closes_at or (r.timer_mode='legacy' and p_max)
  or (r.timer_mode<>'legacy' and p_amount<500)
  or soldkicks_auction_multi_test.marketplace_listing_allows_new_trade(r.listing_id,p_buyer) is not true
 then return jsonb_build_object('outcome','unavailable'); end if;
 select * into c from soldkicks_auction_multi_test.buyer_setup_consent
  where round_id=p_round and room_id=r.room_id and buyer_id=p_buyer and account_id=r.seller_account
    and state='ready' and verified_at<=t and setup_intent_id is not null and payment_method_id is not null;
 if not found or not public.soldkicks_auction_multi_test_has_buyer_shipping(r.room_id,p_round,p_buyer,c.consent_id)
 then return jsonb_build_object('outcome','verification_required'); end if;
 select * into last_bid from soldkicks_auction_multi_test.accepted_bids
  where round_id=p_round order by amount_cents desc,accepted_at,bid_id limit 1;
 next_cents:=coalesce(last_bid.amount_cents+r.increment_cents,r.opening_cents);
 if r.timer_mode='legacy' then
  if p_amount<next_cents then return jsonb_build_object('outcome','not_a_raise'); end if;
  insert into soldkicks_auction_multi_test.accepted_bids(bid_id,round_id,buyer_id,consent_id,amount_cents)
   values(p_bid,p_round,p_buyer,c.consent_id,p_amount);
  return jsonb_build_object('outcome','accepted','bidId',p_bid,'amountCents',p_amount);
 end if;
 select * into own from soldkicks_auction_multi_test.proxy_offers where round_id=p_round and buyer_id=p_buyer;
 if (own.buyer_id is not null and p_amount<=own.max_cents) or (last_bid.buyer_id=p_buyer and not p_max)
  or (last_bid.buyer_id is distinct from p_buyer and p_amount<next_cents)
 then return jsonb_build_object('outcome','not_a_raise'); end if;
 if clock_timestamp()>=r.closes_at then return jsonb_build_object('outcome','unavailable'); end if;
 insert into soldkicks_auction_multi_test.proxy_bid_requests(bid_id,round_id,buyer_id,consent_id,submitted_cents,is_max)
  values(p_bid,p_round,p_buyer,c.consent_id,p_amount,p_max) returning priority into priority_number;
 insert into soldkicks_auction_multi_test.proxy_offers(round_id,buyer_id,consent_id,max_cents,is_max,priority)
  values(p_round,p_buyer,c.consent_id,p_amount,p_max,priority_number)
 on conflict(round_id,buyer_id) do update set
  consent_id=excluded.consent_id,max_cents=excluded.max_cents,is_max=excluded.is_max,priority=excluded.priority;
 if last_bid.buyer_id=p_buyer then return jsonb_build_object('outcome','accepted','bidId',p_bid,'amountCents',p_amount); end if;
 select * into winner from soldkicks_auction_multi_test.proxy_offers where round_id=p_round order by max_cents desc,priority limit 1;
 select max(max_cents) into opponent from soldkicks_auction_multi_test.proxy_offers where round_id=p_round and buyer_id<>winner.buyer_id;
 price:=greatest(r.opening_cents,coalesce(last_bid.amount_cents,r.opening_cents),
   case when winner.buyer_id=p_buyer and not p_max then p_amount else r.opening_cents end,
   least(winner.max_cents,coalesce(opponent+r.increment_cents,r.opening_cents)));
 if price>winner.max_cents or (winner.buyer_id is distinct from last_bid.buyer_id and last_bid.bid_id is not null and price<=last_bid.amount_cents)
 then raise check_violation; end if;
 if last_bid.bid_id is null or price>last_bid.amount_cents then
  insert into soldkicks_auction_multi_test.accepted_bids(bid_id,round_id,buyer_id,consent_id,amount_cents)
   values(p_bid,p_round,winner.buyer_id,winner.consent_id,price) returning * into public_bid;
  if r.timer_mode='anti_snipe' and public_bid.accepted_at>=r.closes_at-interval '3 seconds' then
   insert into soldkicks_auction_multi_test.timer_extensions values(p_round,r.extension_count+1,p_bid);
   update soldkicks_auction_multi_test.due_rounds set closes_at=closes_at+interval '5 seconds',
      extension_count=extension_count+1 where round_id=p_round;
   update soldkicks_auction_multi_test.sneaker_listings set ends_at=r.closes_at+interval '5 seconds'
    where id=r.listing_id and ends_at=r.closes_at and stream_id=r.room_id and live_round_started_at=r.opened_at and status='active';
   if not found then raise check_violation; end if;
  end if;
 end if;
 return jsonb_build_object('outcome','accepted','bidId',p_bid,'amountCents',p_amount);
exception when unique_violation then return jsonb_build_object('outcome','conflict');
 when check_violation then return jsonb_build_object('outcome','unavailable');
end;
$f$;

create or replace function public.soldkicks_auction_multi_test_write_verified_bid(p_round uuid,p_buyer uuid,p_bid uuid,p_amount integer)
returns jsonb language sql security definer set search_path='' as $f$
 select soldkicks_auction_multi_test.write_proxy_bid(p_round,p_buyer,p_bid,p_amount,false)
$f$;
create function public.soldkicks_auction_multi_test_write_verified_max_bid(p_round uuid,p_buyer uuid,p_bid uuid,p_amount integer)
returns jsonb language sql security definer set search_path='' as $f$
 select soldkicks_auction_multi_test.write_proxy_bid(p_round,p_buyer,p_bid,p_amount,true)
$f$;

revoke all on function soldkicks_auction_multi_test.write_proxy_bid(uuid,uuid,uuid,integer,boolean),
 public.soldkicks_auction_multi_test_browser_draft_enhanced(text,text,uuid,uuid,text,uuid,uuid,integer,text,integer,integer),
 public.soldkicks_auction_multi_test_write_verified_max_bid(uuid,uuid,uuid,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_test_browser_draft_enhanced(text,text,uuid,uuid,text,uuid,uuid,integer,text,integer,integer),
 public.soldkicks_auction_multi_test_write_verified_max_bid(uuid,uuid,uuid,integer)
 to service_role;
create or replace function public.soldkicks_auction_multi_test_browser_actor(
 p_platform text,p_origin text,p_room uuid,p_actor uuid
) returns jsonb language plpgsql stable security definer set search_path='' as $browser$
declare h soldkicks_auction_multi_test.host_rooms;
 v jsonb; role_name text; lots jsonb; cfg soldkicks_auction_multi_test.round_bid_policy;
 round_key uuid; leader soldkicks_auction_multi_test.accepted_bids; own_max int;
begin
 if public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin) is null then return null; end if;
 select * into h from soldkicks_auction_multi_test.host_rooms where room_id=p_room;
 if not found or not soldkicks_auction_multi_test.actor_room_matches(p_room,p_actor,h.seller_id,h.seller_account)
   then return null; end if;
 role_name:=case when p_actor=h.seller_id then 'seller' else 'buyer' end;
 v:=public.soldkicks_auction_multi_test_read_actor_view(p_room,p_actor,h.seller_id,h.seller_account);
 if role_name='seller' then
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'label',i.label) order by i.id),'[]'::jsonb) into lots
  from (select id,coalesce(nullif(left(btrim(concat_ws(' ',brand,model_name)),140),''),'Queued sneaker') label
    from soldkicks_auction_multi_test.sneaker_listings
    where seller_id=p_actor and listing_type='live_auction' and status='queued' and stream_id is null
      and is_official is false and is_dropship is false and live_auto_payment is false
      and moderated_at is null and live_moderated_at is null and coalesce(cardinality(photo_urls),0)>0
    order by id limit 20) i;
 end if;
 round_key:=(v->>'roundId')::uuid;
 select * into cfg from soldkicks_auction_multi_test.round_bid_policy where round_id=round_key;
 select * into leader from soldkicks_auction_multi_test.accepted_bids
  where round_id=round_key order by amount_cents desc,accepted_at,bid_id limit 1;
 select max_cents into own_max from soldkicks_auction_multi_test.proxy_offers where round_id=round_key and buyer_id=p_actor and is_max;
 -- Shape and no-bid enforcement are repeated by the HTTP server.
 return coalesce(v,jsonb_build_object('roomId',p_room,'state','idle'))||
   jsonb_build_object('role',role_name,'lots',coalesce(lots,'[]'::jsonb),'enhancedBidding',true,
     'timerMode',cfg.timer_mode,'durationSeconds',cfg.duration_seconds,'incrementCents',coalesce(cfg.increment_cents,100),
     'currentCents',leader.amount_cents,'leading',coalesce(leader.buyer_id=p_actor,false),'yourMaxCents',own_max);
end;
$browser$;

notify pgrst,'reload schema';
commit;
