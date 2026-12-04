begin;
set local lock_timeout='5s';

alter table public.sneaker_listings add column moderated_at timestamptz;

-- Restrictive rather than permissive: public feeds, seller-owned visibility,
-- saved links and LIVE room joins cannot bypass a takedown. Administrators use
-- the existing verified server route and service role, never this policy.
create policy listing_moderation_visibility on public.sneaker_listings
  as restrictive for all to anon,authenticated
  using(moderated_at is null) with check(moderated_at is null);

create function public.guard_unmoderated_listing(p_listing uuid)
returns void language plpgsql security definer set search_path='' as $$
declare hidden timestamptz;
begin
  select l.moderated_at into hidden from public.sneaker_listings l where l.id=p_listing for share;
  if hidden is not null then raise exception 'This listing is unavailable'; end if;
end $$;
revoke all on function public.guard_unmoderated_listing(uuid) from public,anon,authenticated;

create function public.marketplace_listing_allows_new_trade(p_listing uuid,p_buyer uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(
    select 1 from public.sneaker_listings l where l.id=p_listing and l.moderated_at is null and l.live_moderated_at is null
      and not public.marketplace_account_is_banned(l.seller_id)
      and (p_buyer is null or not public.marketplace_account_is_banned(p_buyer))
  )
$$;
revoke all on function public.marketplace_listing_allows_new_trade(uuid,uuid) from public,anon,authenticated;
grant execute on function public.marketplace_listing_allows_new_trade(uuid,uuid) to service_role;

-- Triggers fence the actual mutations under the same listing-row lock as a
-- takedown, including callers outside the browser. No historical order or
-- payment rows are deleted or force-transitioned.
create function public.guard_listing_transaction() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.guard_unmoderated_listing(new.listing_id);
  if tg_table_name='bids' then
    if not public.marketplace_listing_allows_new_trade(new.listing_id,new.bidder_id) then
      raise exception 'This listing is unavailable';
    end if;
  elsif not public.marketplace_listing_allows_new_trade(new.listing_id,new.buyer_id) then
    raise exception 'This listing is unavailable';
  end if;
  return new;
end $$;
revoke all on function public.guard_listing_transaction() from public,anon,authenticated;
create trigger guard_moderated_order_insert before insert on public.orders
  for each row when(new.listing_id is not null) execute function public.guard_listing_transaction();
-- Orders are already locked by this point; don't acquire a second row lock
-- in reverse order relative to payment-webhook processing. The public
-- checkout API also rechecks visibility before making a new hosted session.
-- A verified completion that records a paid/fulfilled status is not a new
-- pending binding; let the existing payment webhook reconcile it even if its
-- provider response arrived after the takedown.
create function public.guard_moderated_checkout_binding() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if not public.marketplace_listing_allows_new_trade(new.listing_id,new.buyer_id) then
    raise exception 'This listing is unavailable';
  end if;
  return new;
end $$;
revoke all on function public.guard_moderated_checkout_binding() from public,anon,authenticated;
create trigger guard_moderated_order_checkout_binding before update of stripe_session_id on public.orders
  for each row when(old.stripe_session_id is null and new.stripe_session_id is not null
    and new.listing_id is not null and new.status='pending')
  execute function public.guard_moderated_checkout_binding();
create trigger guard_moderated_bid_insert before insert on public.bids
  for each row execute function public.guard_listing_transaction();
create trigger guard_moderated_hold_insert before insert on public.live_bid_holds
  for each row execute function public.guard_listing_transaction();
create trigger guard_moderated_preview_settlement_insert before insert on public.storefront_preview_settlements
  for each row execute function public.guard_listing_transaction();

create function public.guard_moderated_live_pin() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.pinned_listing_id is not null then
    perform public.guard_unmoderated_listing(new.pinned_listing_id);
  end if;
  return new;
end $$;
revoke all on function public.guard_moderated_live_pin() from public,anon,authenticated;
create trigger guard_moderated_room_initial_pin before insert on public.live_streams
  for each row when(new.pinned_listing_id is not null) execute function public.guard_moderated_live_pin();
create trigger guard_moderated_room_repin before update of pinned_listing_id on public.live_streams
  for each row when(old.pinned_listing_id is distinct from new.pinned_listing_id and new.pinned_listing_id is not null)
  execute function public.guard_moderated_live_pin();

create function public.guard_listing_moderation_write() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.moderated_at is not null then raise exception 'Listing takedowns require a moderator'; end if;
    if new.storefront_relisted_from is not null then
      perform public.guard_unmoderated_listing(new.storefront_relisted_from);
    end if;
  elsif new.moderated_at is distinct from old.moderated_at and
    (old.moderated_at is not null or new.moderated_at is null
      or current_setting('soldkicks.listing_takedown',true) is distinct from 'hide:'||old.id::text) then
    raise exception 'Listing takedowns require a moderator';
  end if;
  return new;
end $$;
revoke all on function public.guard_listing_moderation_write() from public,anon,authenticated;
create trigger require_audited_listing_takedown before insert or update of moderated_at,storefront_relisted_from
  on public.sneaker_listings for each row execute function public.guard_listing_moderation_write();

create function public.guard_moderated_buyer_inquiry() returns trigger
language plpgsql security definer set search_path='' as $$
declare item uuid;
begin
  select listing_id into item from soldkicks_bid_inquiries_private.threads
  where id=new.thread_id and buyer_id=new.author_id;
  if item is not null then
    begin
      perform public.guard_unmoderated_listing(item);
    exception when raise_exception then
      raise exception using errcode='PT409',message='This listing is not accepting questions.';
    end;
  end if;
  return new;
end $$;
revoke all on function public.guard_moderated_buyer_inquiry() from public,anon,authenticated;
create trigger guard_moderated_buyer_inquiry before insert on soldkicks_bid_inquiries_private.messages
  for each row execute function public.guard_moderated_buyer_inquiry();

create or replace function public.list_storefront_bid_inquiries(p_listing uuid,p_skip integer default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  clock_now timestamptz:=clock_timestamp();
  response jsonb;
begin
  if actor is null then raise exception using errcode='PT401',message='Log in to continue.'; end if;

  with page as materialized (
    select t.id,t.bumped_at,other.username
    from soldkicks_bid_inquiries_private.threads t
    left join public.marketplace_profiles other on other.id=case when t.seller_id=actor then t.buyer_id else t.seller_id end
    where t.listing_id=p_listing and (t.buyer_id=actor or t.seller_id=actor)
    order by t.bumped_at desc,t.id desc
    limit 21 offset least(10000,greatest(0,coalesce(p_skip,0)))
  )
  select jsonb_build_object(
    'accepting',exists(
      select 1 from public.sneaker_listings l
      where l.id=p_listing and l.seller_id<>actor and not l.is_official and l.status='active'
        and l.moderated_at is null and not public.marketplace_account_is_banned(l.seller_id)
        and not public.marketplace_account_is_banned(actor)
        and l.listing_type='timed_auction' and l.storefront_bid_messages_enabled
        and l.storefront_starts_at<=clock_now and l.ends_at>clock_now
    ),
    'threads',coalesce((
      select jsonb_agg(jsonb_build_object('id',x.id,'username',x.username,'updatedAt',x.bumped_at)
                        order by x.bumped_at desc,x.id desc)
      from (select * from page order by bumped_at desc,id desc limit 20) x
    ),'[]'::jsonb),
    'hasMore',(select count(*)>20 from page)
  ) into response;
  return response;
end $$;

create function public.moderator_hide_listing(p_actor uuid,p_admin_email text,p_listing uuid,p_reason text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  reason text:=btrim(p_reason);
  starting_room uuid;
  item public.sneaker_listings;
  stamp timestamptz;
  detached boolean:=false;
begin
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
  if reason is null or char_length(reason) not between 3 and 300 or reason ~ '[[:cntrl:]]' then
    raise exception 'Provide a takedown reason of up to 300 characters';
  end if;
  select l.stream_id into starting_room from public.sneaker_listings l where l.id=p_listing;
  if not found then raise exception 'Listing not found'; end if;

  -- Shared Live Room lock order: room first, then listing. If another request
  -- reattached it between the preliminary read and the lock, fail safely and
  -- let a later request reread instead of acquiring in reverse order.
  if starting_room is not null then
    perform 1 from public.live_streams r where r.id=starting_room for update;
  end if;
  select * into item from public.sneaker_listings l where l.id=p_listing for update;
  if not found then raise exception 'Listing not found'; end if;
  if item.moderated_at is not null then
    return jsonb_build_object('listingId',item.id,'roomId',item.stream_id,'alreadyHidden',true);
  end if;
  if item.stream_id is distinct from starting_room then
    raise exception 'The live listing changed. Refresh and retry the takedown';
  end if;
  stamp:=clock_timestamp();
  if starting_room is not null then
    update public.live_streams set pinned_listing_id=null,auction_promo=''
      where id=starting_room and pinned_listing_id=item.id;
    detached:=found;
  end if;

  perform set_config('soldkicks.listing_takedown','hide:'||item.id::text,true);
  update public.sneaker_listings
    set moderated_at=stamp,
      live_moderated_at=case when item.listing_type='live_auction' then coalesce(item.live_moderated_at,stamp)
        else item.live_moderated_at end
    where id=item.id;
  perform set_config('soldkicks.listing_takedown','',true);

  insert into public.marketplace_moderation_actions(actor_id,action,room_id,target_user_id,listing_id,reason,detail)
  values(p_actor,'hide_listing',starting_room,item.seller_id,item.id,reason,
    jsonb_build_object('detachedLivePin',detached,'listingType',item.listing_type));
  return jsonb_build_object('listingId',item.id,'roomId',starting_room,'alreadyHidden',false);
end $$;
revoke all on function public.moderator_hide_listing(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.moderator_hide_listing(uuid,text,uuid,text) to service_role;

create or replace function public.guard_storefront_timed_bid() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  mutation text:=coalesce(current_setting('soldkicks.storefront_bid_mutation',true),'');
begin
  if tg_op='INSERT' then
    if new.storefront_starts_at is not null and current_user in ('anon','authenticated') then
      raise exception 'Use the seller studio to publish a timed storefront bid';
    end if;
    if new.storefront_early_ended_at is not null or new.storefront_bid_messages_enabled then
      raise exception 'Publish first, then use storefront bid settings';
    end if;
    return new;
  end if;
  if old.storefront_starts_at is null then
    if tg_op='DELETE' then return old; end if;
    if new.storefront_starts_at is not null then
      raise exception 'Publish a new listing to create a timed storefront bid';
    end if;
    return new;
  end if;
  if tg_op='DELETE' or current_user in ('anon','authenticated') then
    raise exception 'A published storefront bid is locked. Relist it after it closes.';
  end if;

  if current_setting('soldkicks.listing_takedown',true)='hide:'||old.id::text then
    if old.moderated_at is not null or new.moderated_at is null
      or (to_jsonb(new)-'moderated_at') is distinct from (to_jsonb(old)-'moderated_at') then
      raise exception 'Invalid storefront listing takedown';
    end if;
    return new;
  end if;

  -- These authorization scopes are set transaction-locally only by the
  -- service RPCs below, after ownership is checked under the listing lock.
  if mutation='end:'||old.id::text then
    if old.storefront_early_ended_at is not null
      or new.storefront_early_ended_at is null
      or new.storefront_early_ended_at<old.storefront_starts_at
      or new.storefront_early_ended_at>=old.ends_at
      or new.storefront_early_ended_at>clock_timestamp()
      or new.ends_at is distinct from new.storefront_early_ended_at
      or (to_jsonb(new) - 'ends_at' - 'storefront_early_ended_at')
        is distinct from (to_jsonb(old) - 'ends_at' - 'storefront_early_ended_at') then
      raise exception 'Invalid early close for this storefront bid';
    end if;
    return new;
  end if;
  if mutation='messages:'||old.id::text then
    if (to_jsonb(new) - 'storefront_bid_messages_enabled')
      is distinct from (to_jsonb(old) - 'storefront_bid_messages_enabled') then
      raise exception 'Invalid message settings update for this storefront bid';
    end if;
    return new;
  end if;
  if (to_jsonb(new) - 'high_bidder_id' - 'high_bid_cents')
    is distinct from (to_jsonb(old) - 'high_bidder_id' - 'high_bid_cents') then
    raise exception 'A published storefront bid is locked. Relist it after it closes.';
  end if;
  return new;
end $$;

create or replace function public.reserve_checkout(p_user uuid, p_listing uuid, p_room uuid) returns public.orders
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; purchase public.orders; seller public.marketplace_profiles; amount integer; room public.live_streams; moment timestamptz;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or item.is_official or item.status <> 'active' or item.seller_id=p_user then raise exception 'Listing is unavailable'; end if;
  select * into purchase from public.orders where listing_id=p_listing and status='pending';
  if purchase.id is not null then
    if purchase.buyer_id <> p_user then raise exception 'Another checkout is in progress'; end if;
    return purchase;
  end if;
  if not public.marketplace_listing_allows_new_trade(p_listing,p_user) then raise exception 'This listing is unavailable'; end if;
  moment := clock_timestamp();
  -- A winning bid was placed while the room was live and can be settled after it ends.
  if item.listing_type='live_auction' and (item.ends_at is null or item.ends_at > moment) then
    if room.id is null or room.id is distinct from item.stream_id or room.seller_id is distinct from item.seller_id
       or room.status <> 'live' or room.pinned_listing_id is distinct from item.id then
      raise exception 'This sneaker is only available in its live room';
    end if;
  end if;
  if item.listing_type='buy_now' then amount:=item.price_cents;
  elsif item.ends_at <= moment then
    if item.high_bidder_id is distinct from p_user then raise exception 'Checkout is reserved for the auction winner'; end if;
    amount:=item.high_bid_cents;
  elsif item.listing_type='timed_auction' and item.high_bidder_id is null then amount:=item.buy_now_cents;
  end if;
  if amount is null then raise exception 'Buy Now is unavailable'; end if;
  select * into seller from public.marketplace_profiles where id=item.seller_id;
  if not seller.seller_verified then raise exception 'Seller cannot accept payments'; end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at)
  values(p_listing,p_user,item.seller_id,amount,round(amount*0.07),seller.stripe_account_id,clock_timestamp()+interval '45 minutes')
  returning * into purchase;
  return purchase;
end $$;

create or replace function public.reserve_manual_market_checkout(p_user uuid,p_listing uuid,p_room uuid,p_livemode boolean,p_official_enabled boolean)
returns public.orders language plpgsql set search_path='' as $$
declare item public.sneaker_listings;
begin
  if p_room is not null then perform 1 from public.live_streams where id=p_room for share; end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not public.marketplace_listing_allows_new_trade(p_listing,p_user) then raise exception 'This listing is unavailable'; end if;
  if item.listing_type='live_auction' and item.live_auto_payment then
    raise exception 'This auction uses the saved card for the winning bid. Check your payment status.';
  end if;
  return public.reserve_market_checkout(p_user,p_listing,p_room,p_livemode,p_official_enabled);
end $$;

create or replace function public.reserve_official_live_checkout(p_user uuid,p_listing uuid)
returns public.orders language plpgsql set search_path='' as $$
declare item public.sneaker_listings; purchase public.orders;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found or not public.marketplace_listing_allows_new_trade(p_listing,p_user) or not item.is_official or item.listing_type<>'buy_now' or item.seller_id=p_user then
    raise exception 'Official checkout is unavailable';
  end if;
  -- Only release reservations that could never have handed a Checkout URL to a
  -- buyer. Bound sessions require an authoritative Stripe expiry event instead.
  update public.orders set status='expired'
    where listing_id=p_listing and is_official and payment_livemode is true
      and status='pending' and stripe_session_id is null
      and checkout_expires_at<=clock_timestamp();
  -- Reuse the existing inventory lock, immutable cost snapshot, and stock checks.
  purchase:=public.reserve_market_checkout(p_user,p_listing,null,true,true);
  if not purchase.is_official or purchase.payment_livemode is distinct from true
    or purchase.fee_cents<>0 or coalesce(purchase.stripe_account_id,'')<>'' then
    raise exception 'Official checkout is unavailable';
  end if;
  return purchase;
end $$;

create or replace function public.prepare_storefront_preview_settlement(
  p_listing uuid,p_second boolean default false,p_seller uuid default null
) returns public.storefront_preview_settlements
language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  picked public.bids;
  consent public.storefront_preview_bid_consents;
  first_attempt public.storefront_preview_settlements;
  attempt public.storefront_preview_settlements;
  at_time timestamptz;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  at_time:=clock_timestamp();
  if item.id is null or item.moderated_at is not null or item.storefront_starts_at is null or item.status<>'active'
     or item.ends_at>at_time or item.high_bidder_id is null then
    if p_second then raise exception 'This storefront bid has no eligible offer'; end if;
    return null;
  end if;
  if exists(select 1 from public.sneaker_listings where storefront_relisted_from=p_listing) then
    if p_second then raise exception 'This storefront bid has already been relisted'; end if;
    return null;
  end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status not in ('expired','failed','cancelled')) then
    if p_second then raise exception 'This storefront bid already has a checkout or order'; end if;
    return null;
  end if;
  select * into first_attempt from public.storefront_preview_settlements
    where listing_id=p_listing and ordinal=1;
  if p_second then
    if p_seller is distinct from item.seller_id or first_attempt.id is null or first_attempt.state<>'expired'
       or first_attempt.recovery_until>at_time or first_attempt.stripe_intent_canceled_at is null then
      raise exception 'Wait until the first winner is confirmed unpaid and the 24-hour window closes';
    end if;
    select * into attempt from public.storefront_preview_settlements where listing_id=p_listing and ordinal=2;
    if attempt.id is not null then return attempt; end if;
    select * into picked from public.bids
      where listing_id=p_listing and bidder_id<>first_attempt.buyer_id
      order by amount_cents desc,id desc limit 1;
  else
    if first_attempt.id is not null then return first_attempt; end if;
    -- A fresh off-session attempt must actually be near the advertised close.
    if item.ends_at<=at_time-interval '24 hours' then return null; end if;
    select * into picked from public.bids
      where listing_id=p_listing and bidder_id=item.high_bidder_id and amount_cents=item.high_bid_cents
      order by id desc limit 1;
  end if;
  if picked.id is not null and not public.marketplace_listing_allows_new_trade(p_listing,picked.bidder_id) then
    if p_second then raise exception 'The next bidder is not available'; end if;
    return null;
  end if;
  select * into consent from public.storefront_preview_bid_consents where bid_id=picked.id;
  if consent.bid_id is null then
    if p_second then raise exception 'The next bidder has no eligible storefront preview authorization'; end if;
    return null;
  end if;
  insert into public.storefront_preview_settlements(listing_id,bid_id,buyer_id,ordinal,amount_cents,
    stripe_customer_id,stripe_payment_method_id,state,recovery_until)
  values(p_listing,picked.id,picked.bidder_id,case when p_second then 2 else 1 end,picked.amount_cents,
    consent.stripe_customer_id,consent.stripe_payment_method_id,
    case when p_second then 'recovery_open' else 'pending' end,
    case when p_second then at_time+interval '24 hours' else null end)
  returning * into attempt;
  return attempt;
end $$;

create or replace function public.claim_storefront_preview_settlement(p_attempt uuid,p_lease uuid)
returns public.storefront_preview_settlements
language sql volatile security invoker set search_path='' as $$
  update public.storefront_preview_settlements
  set lease_token=p_lease,lease_until=clock_timestamp()+interval '90 seconds',updated_at=clock_timestamp()
  where id=p_attempt and state not in ('paid','expired')
    and (lease_until is null or lease_until<=clock_timestamp())
    and (stripe_intent_id is not null or recovery_session_id is not null or exists (
      select 1 from public.sneaker_listings l where l.id=listing_id and l.moderated_at is null
    ))
  returning *
$$;

create or replace function public.list_due_storefront_preview_settlements(p_limit integer default 8)
returns table(listing_id uuid)
language sql stable security invoker set search_path='' as $$
  with candidates as (
    select s.listing_id,s.next_check_at due
    from public.storefront_preview_settlements s join public.sneaker_listings l on l.id=s.listing_id
    where public.marketplace_listing_allows_new_trade(l.id,s.buyer_id) and s.state not in ('paid','expired') and s.next_check_at<=statement_timestamp()
      and (s.lease_until is null or s.lease_until<=statement_timestamp())
    union all
    select l.id,l.ends_at
    from public.sneaker_listings l
    where public.marketplace_listing_allows_new_trade(l.id,l.high_bidder_id) and l.storefront_starts_at is not null and l.status='active'
      and l.ends_at>statement_timestamp()-interval '24 hours' and l.ends_at<=statement_timestamp()
      and not exists (select 1 from public.storefront_preview_settlements s where s.listing_id=l.id)
      and not exists (select 1 from public.sneaker_listings successor where successor.storefront_relisted_from=l.id)
      and exists (
        select 1 from public.bids b join public.storefront_preview_bid_consents c on c.bid_id=b.id
        where b.listing_id=l.id and b.bidder_id=l.high_bidder_id and b.amount_cents=l.high_bid_cents
      )
  )
  select listing_id from candidates order by due,listing_id limit least(20,greatest(1,coalesce(p_limit,8)))
$$;

-- Existing cleanup may release an uncommitted card authorization after a
-- takedown. A hold attached to a payable/paid order is kept for authoritative
-- reconciliation; this transaction itself never calls a payment provider.
create function public.moderated_live_hold_has_payment(p_listing uuid,p_intent text,p_bid bigint)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists (
    select 1 from public.orders o
    where o.listing_id=p_listing and o.status not in ('expired','failed','cancelled')
      and (o.stripe_payment_intent_id=p_intent or exists (
        select 1 from public.live_auction_payments a where a.order_id=o.id and a.bid_id=p_bid
      ))
  )
$$;
revoke all on function public.moderated_live_hold_has_payment(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.moderated_live_hold_has_payment(uuid,text,bigint) to service_role;

create or replace function public.list_releasable_live_bid_holds(p_mode boolean,p_listing uuid default null)
returns table(id uuid,stripe_intent_id text) language sql volatile set search_path='' as $$
  select h.id,h.stripe_intent_id from public.live_bid_holds h
  join public.sneaker_listings s on s.id=h.listing_id
  left join public.bids b on b.id=h.bid_id
  where (p_listing is null or h.listing_id=p_listing) and h.livemode=p_mode
    and h.released_at is null and h.stripe_intent_id is not null and (
    (s.moderated_at is not null and not public.moderated_live_hold_has_payment(h.listing_id,h.stripe_intent_id,h.bid_id))
    or (s.moderated_at is null and (
    (h.bid_id is null and (
      h.expires_at<=clock_timestamp()
      or s.ends_at<=clock_timestamp()
      or s.status<>'active'
      or s.live_round_started_at is distinct from h.round_started_at
    ))
    or (h.bid_id is not null and (
      s.live_round_started_at is distinct from h.round_started_at
      or b.bidder_id is distinct from s.high_bidder_id
      or b.amount_cents is distinct from s.high_bid_cents
    )))))
  order by (h.bid_id is not null) desc,h.expires_at limit 20;
$$;

-- A candidate seen while another transaction commits its winning bid is not
-- authority to cancel. Lock in the same order as bid acceptance and recheck.
create or replace function public.claim_releasable_live_bid_hold(p_hold uuid,p_mode boolean)
returns boolean language plpgsql volatile set search_path='' as $$
declare h public.live_bid_holds; s public.sneaker_listings; b public.bids; item_id uuid;
begin
  select listing_id into item_id from public.live_bid_holds where id=p_hold and livemode=p_mode;
  if not found then return false; end if;
  select * into s from public.sneaker_listings where id=item_id for update;
  select * into h from public.live_bid_holds where id=p_hold and livemode=p_mode for update;
  if h.id is null or h.released_at is not null or h.stripe_intent_id is null then return false; end if;
  if s.moderated_at is not null then
    if public.moderated_live_hold_has_payment(h.listing_id,h.stripe_intent_id,h.bid_id) then return false; end if;
    if h.bid_id is null then
      update public.live_bid_holds set expires_at=least(expires_at,clock_timestamp()) where id=h.id;
    end if;
    return true;
  end if;
  if h.bid_id is null then
    if not coalesce(h.expires_at<=clock_timestamp() or s.ends_at<=clock_timestamp()
      or s.status<>'active' or s.live_round_started_at is distinct from h.round_started_at,false) then return false; end if;
    -- A future bid commit can never accept the intent after we ask Stripe to cancel.
    update public.live_bid_holds set expires_at=least(expires_at,clock_timestamp()) where id=h.id;
    return true;
  end if;
  select * into b from public.bids where id=h.bid_id;
  return s.live_round_started_at is distinct from h.round_started_at
    or b.bidder_id is distinct from s.high_bidder_id or b.amount_cents is distinct from s.high_bid_cents;
end $$;

commit;
