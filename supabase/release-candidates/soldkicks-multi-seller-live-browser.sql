-- Additive gated browser adapter for the independent live settlement ledger.
-- Apply only after enrollment, admission, writers and signed terminal tables.
-- No rollout switches, privileges for browsers, or existing data changes.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
create table soldkicks_auction_direct.multi_live_browser_setup (
 round_id uuid not null references soldkicks_auction_direct.multi_seller_round_admissions_v1(round_id),
 buyer_id uuid not null references public.marketplace_profiles(id),
 consent_id uuid not null unique default gen_random_uuid(),
 consent_version text not null check(consent_version='soldkicks-direct-auction-card-v1'),
 account_id text not null,
 customer_id text not null unique check(customer_id~'^cus_[A-Za-z0-9]{4,120}$'),
 session_id text unique check(session_id~'^cs_live_[A-Za-z0-9_]{3,140}$'),
 setup_id text unique check(setup_id~'^seti_[A-Za-z0-9]{4,120}$'),
 method_id text check(method_id~'^pm_[A-Za-z0-9]{4,120}$'),
 created_at timestamptz not null default clock_timestamp(),
 primary key(round_id,buyer_id),
 check((setup_id is null)=(method_id is null) and (setup_id is null or session_id is not null))
);
alter table soldkicks_auction_direct.multi_live_browser_setup enable row level security;
revoke all on soldkicks_auction_direct.multi_live_browser_setup from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.multi_live_browser_enabled()
returns boolean language sql stable set search_path='' as $f$
 select soldkicks_auction_direct.multi_live_enabled() and coalesce(
   a @> jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','browser')
   and (a->>'deploymentSha')~'^[a-f0-9]{40}$',false)
 from (select public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','browser') a) verified
$f$;
revoke all on function soldkicks_auction_direct.multi_live_browser_enabled() from public,anon,authenticated,service_role;

create function public.soldkicks_auction_multi_live_browser_room(p_room uuid)
returns boolean language sql stable security definer set search_path='' as $f$
 select exists(select 1 from soldkicks_auction_direct.multi_seller_round_admissions_v1 a
   where a.room_id=p_room and a.retired_at is null)
   or (soldkicks_auction_direct.multi_live_browser_enabled() and exists(
      select 1 from public.live_streams r join soldkicks_auction_direct.multi_seller_bindings b on b.seller_id=r.seller_id
      where r.id=p_room and r.status='live' and r.moderation_ended_at is null and b.account_id is not null
       and b.eligible and not soldkicks_auction_direct.multi_seller_existing(r.seller_id,b.account_id)))
$f$;
create function public.soldkicks_auction_multi_live_browser_actor(p_room uuid,p_actor uuid)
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
  'nextCents',coalesce((select max(h.amount_cents)+100 from soldkicks_auction_direct.multi_live_bids h where h.round_id=a.round_id),a.opening_cents),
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

-- The lock and exception block make frozen mapping + preparation atomic.
create function public.soldkicks_auction_multi_live_browser_prepare(p_room uuid,p_actor uuid,p_listing uuid,p_opening integer)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare a soldkicks_auction_direct.multi_seller_round_admissions_v1; key uuid:=gen_random_uuid(); out jsonb;
begin
 if not soldkicks_auction_direct.multi_live_browser_enabled() then return null; end if;
 perform 1 from public.live_streams where id=p_room and seller_id=p_actor and status='live'
  and pinned_listing_id is null and moderation_ended_at is null for update;
 if not found then return null; end if;
 select * into a from soldkicks_auction_direct.multi_seller_round_admissions_v1 where room_id=p_room and retired_at is null;
 if found then
   if row(a.listing_id,a.opening_cents) is distinct from row(p_listing,p_opening)
     or a.expires_at<=statement_timestamp() or exists(select 1 from soldkicks_auction_direct.multi_live_rounds where round_id=a.round_id)
   then return null; end if;
   return public.soldkicks_auction_read_multi_seller_admission_v1(p_room,a.round_id,p_actor);
 end if;
 if not public.soldkicks_auction_freeze_multi_seller_round(p_actor,p_room,key,p_listing) then return null; end if;
 out:=public.soldkicks_auction_stage_multi_seller_admission_v1(p_actor,p_room,key,p_listing,p_opening);
 if out is null then raise no_data_found; end if;
 return out;
exception when no_data_found or unique_violation then return null;
end;
$f$;
create function public.soldkicks_auction_multi_live_browser_cancel(p_room uuid,p_actor uuid,p_round uuid)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
 perform 1 from soldkicks_auction_direct.multi_seller_round_admissions_v1
 where room_id=p_room and round_id=p_round and seller_id=p_actor for update;
 if not found or exists(select 1 from soldkicks_auction_direct.multi_live_rounds where round_id=p_round) then return false;end if;
 return public.soldkicks_auction_retire_multi_seller_admission_v1(p_actor,p_room,p_round);
end;
$f$;

create function public.soldkicks_auction_multi_live_browser_setup(p_room uuid,p_round uuid,p_buyer uuid,p_op text,p_value jsonb)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare a soldkicks_auction_direct.multi_seller_round_admissions_v1;
 s soldkicks_auction_direct.multi_live_browser_setup;
begin
 if not soldkicks_auction_direct.multi_live_browser_enabled() or not soldkicks_auction_direct.multi_seller_verified(p_buyer)
  or p_op is null or p_op not in ('get','reserve','bind','ready','shipping') then return null; end if;
 select * into a from soldkicks_auction_direct.multi_seller_round_admissions_v1
 where room_id=p_room and round_id=p_round and seller_id<>p_buyer and retired_at is null
 and expires_at>clock_timestamp() for update;
 if not found or exists(select 1 from soldkicks_auction_direct.multi_live_rounds where round_id=p_round)
  or not exists(select 1 from public.live_streams where id=p_room and status='live' and moderation_ended_at is null)
  or not public.marketplace_listing_allows_new_trade(a.listing_id,p_buyer)
 then return null; end if;
 if p_op='reserve' then
   insert into soldkicks_auction_direct.multi_live_browser_setup(round_id,buyer_id,consent_version,account_id,customer_id)
    values(p_round,p_buyer,p_value->>'version',a.account_id,p_value->>'customerId') on conflict(round_id,buyer_id) do nothing;
 end if;
 select * into s from soldkicks_auction_direct.multi_live_browser_setup where round_id=p_round and buyer_id=p_buyer;
 if not found or s.account_id<>a.account_id then return null; end if;
 if p_op in ('bind','ready') then
  if s.consent_id::text is distinct from p_value->>'consentId' then return null; end if;
  if p_op='bind' then
   if p_value->>'sessionId' is null or (s.session_id is not null and s.session_id<>p_value->>'sessionId') then return null; end if;
   update soldkicks_auction_direct.multi_live_browser_setup set session_id=p_value->>'sessionId'
   where round_id=p_round and buyer_id=p_buyer returning * into s;
  else
   if s.session_id is null or s.session_id is distinct from p_value->>'sessionId'
      or p_value->>'setupId' is null or p_value->>'methodId' is null
      or (s.setup_id is not null and row(s.setup_id,s.method_id) is distinct from row(p_value->>'setupId',p_value->>'methodId'))
   then return null; end if;
   update soldkicks_auction_direct.multi_live_browser_setup set setup_id=p_value->>'setupId',method_id=p_value->>'methodId'
   where round_id=p_round and buyer_id=p_buyer returning * into s;
  end if;
 elsif p_op='shipping' then
  if s.method_id is null or not public.soldkicks_auction_multi_live_record_ready(
    p_room,p_round,p_buyer,s.consent_id,s.account_id,s.customer_id,s.setup_id,s.method_id,p_value)
   then return null; end if;
 end if;
 return jsonb_build_object('roomId',p_room,'roundId',p_round,'buyerId',p_buyer,'consentId',s.consent_id,
 'accountId',s.account_id,'customerId',s.customer_id,'sessionId',s.session_id,'paymentMethodId',s.method_id,
 'mayReplay',s.session_id is null and s.created_at>clock_timestamp()-interval '10 minutes',
 'state',case when s.method_id is not null then 'ready' when s.session_id is not null then 'session_bound' else 'reserved' end);
exception when unique_violation or check_violation or not_null_violation then return null;
end;
$f$;
do $grant$ declare sig text;
begin
 foreach sig in array array['browser_room(uuid)','browser_actor(uuid,uuid)','browser_prepare(uuid,uuid,uuid,integer)',
 'browser_cancel(uuid,uuid,uuid)','browser_setup(uuid,uuid,uuid,text,jsonb)'] loop
 execute 'revoke all on function public.soldkicks_auction_multi_live_'||sig||' from public,anon,authenticated,service_role';
 execute 'grant execute on function public.soldkicks_auction_multi_live_'||sig||' to service_role';
 end loop;
end;
$grant$;
commit;
