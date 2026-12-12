begin;
set local lock_timeout='5s';

-- Separate financial records; no ordinary seller becomes a pilot or auction
-- seller by enrollment here. Only reviewed backend routes may write this lane.
create table public.ordinary_buy_now_sellers (
  user_id uuid primary key references public.marketplace_profiles(id),
  stripe_account_id text unique check (stripe_account_id ~ '^acct_[A-Za-z0-9]+$'),
  terms_version text not null check (length(terms_version) between 1 and 64),
  accepted_at timestamptz not null default clock_timestamp(),
  livemode boolean not null,
  ready boolean not null default false,
  check (not ready or stripe_account_id is not null)
);

create table public.ordinary_buy_now_orders (
  id uuid primary key default gen_random_uuid(),
  -- Listing ID and title are retained even if a never-paid item is deleted.
  listing_id uuid not null,
  buyer_id uuid not null references public.marketplace_profiles(id),
  seller_id uuid not null references public.ordinary_buy_now_sellers(user_id),
  destination text not null check (destination ~ '^acct_[A-Za-z0-9]+$'),
  total_cents integer not null check (total_cents between 500 and 1000000),
  livemode boolean not null,
  title text not null check (length(title) between 1 and 165),
  state text not null default 'reserved' check (state in ('reserved','paid','void','blocked','transferred')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp()+interval '45 minutes'),
  session_started_at timestamptz,
  session_id text unique,
  intent_id text unique check (intent_id ~ '^pi_[A-Za-z0-9]+$'),
  charge_id text unique check (charge_id ~ '^ch_[A-Za-z0-9]+$'),
  paid_at timestamptz,
  shipping jsonb check (shipping is null or (jsonb_typeof(shipping)='object' and octet_length(shipping::text)<=4096)),
  tracking_number text check (tracking_number ~ '^[A-Za-z0-9]{4,80}$'),
  carrier_code integer check (carrier_code>0),
  tracking_tag text unique check (tracking_tag ~ '^skord_[a-z0-9]{32,64}$'),
  registered_at timestamptz,
  pickup_at timestamptz,
  transfer_started_at timestamptz,
  transfer_id text unique check (transfer_id ~ '^tr_[A-Za-z0-9]+$'),
  hold_reason text check(length(hold_reason) between 1 and 80),
  check (buyer_id<>seller_id),
  check (session_id is null or
    (session_started_at is not null and session_id ~ (case when livemode then '^cs_live_[A-Za-z0-9]+$' else '^cs_test_[A-Za-z0-9]+$' end))),
  check (paid_at is null or (session_id is not null and intent_id is not null and charge_id is not null)),
  check (state not in ('paid','transferred') or paid_at is not null),
  check (state<>'reserved' or (paid_at is null and hold_reason is null)),
  check (state<>'void' or paid_at is null),
  check (state<>'transferred' or transfer_id is not null),
  check ((tracking_number is null and carrier_code is null and tracking_tag is null)
    or (tracking_number is not null and carrier_code is not null and tracking_tag is not null and paid_at is not null)),
  check (registered_at is null or
    (paid_at is not null and registered_at>=paid_at and tracking_number is not null and carrier_code is not null and tracking_tag is not null)),
  check (pickup_at is null or (registered_at is not null and pickup_at>=registered_at)),
  check (transfer_started_at is null or (pickup_at is not null and transfer_started_at>=pickup_at)),
  check (transfer_id is null or transfer_started_at is not null)
);

-- Paid and blocked stock stays consumed; only a verified unpaid close frees it.
create unique index ordinary_buy_now_single_stock on public.ordinary_buy_now_orders(listing_id) where state<>'void';
create unique index ordinary_buy_now_single_tracking on public.ordinary_buy_now_orders(carrier_code,upper(tracking_number))
  where tracking_number is not null;
create index ordinary_buy_now_buyer_orders on public.ordinary_buy_now_orders(buyer_id,created_at desc);
create index ordinary_buy_now_seller_orders on public.ordinary_buy_now_orders(seller_id,created_at desc);

alter table public.ordinary_buy_now_sellers enable row level security;
alter table public.ordinary_buy_now_orders enable row level security;
revoke all on public.ordinary_buy_now_sellers,public.ordinary_buy_now_orders from public,anon,authenticated;
grant select,insert,update on public.ordinary_buy_now_sellers,public.ordinary_buy_now_orders to service_role;

-- The provider-side payment, tracking and transfer references become immutable
-- once recorded. Retrying a signed event may confirm, but not replace, a pin.
create function public.guard_ordinary_buy_now_order_binding() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if (new.id,new.listing_id,new.buyer_id,new.seller_id,new.destination,new.total_cents,new.livemode,new.title,new.created_at)
       is distinct from
     (old.id,old.listing_id,old.buyer_id,old.seller_id,old.destination,old.total_cents,old.livemode,old.title,old.created_at)
    or (old.session_started_at is not null and (new.session_started_at,new.expires_at)
      is distinct from (old.session_started_at,old.expires_at))
    or (old.session_id is not null and new.session_id is distinct from old.session_id)
    or (old.paid_at is not null and (new.paid_at,new.intent_id,new.charge_id,new.shipping)
      is distinct from (old.paid_at,old.intent_id,old.charge_id,old.shipping))
    or (old.tracking_number is not null and (new.tracking_number,new.carrier_code,new.tracking_tag)
      is distinct from (old.tracking_number,old.carrier_code,old.tracking_tag))
    or (old.registered_at is not null and new.registered_at is distinct from old.registered_at)
    or (old.pickup_at is not null and new.pickup_at is distinct from old.pickup_at)
    or (old.transfer_started_at is not null and new.transfer_started_at is distinct from old.transfer_started_at)
    or (old.transfer_id is not null and new.transfer_id is distinct from old.transfer_id)
    or (old.transfer_started_at is null and new.transfer_started_at is not null
      and (old.state<>'paid' or old.hold_reason is not null))
    or (old.state='paid' and new.state not in ('paid','blocked','transferred'))
    or (old.state='void' and new.state<>'void')
    or (old.state='blocked' and new.state<>'blocked')
    or (old.state='transferred' and new.state not in ('transferred','blocked'))
    or (old.state='reserved' and new.state='transferred') then
    raise exception 'Ordinary order binding cannot be changed';
  end if;
  return new;
end $$;
revoke all on function public.guard_ordinary_buy_now_order_binding() from public,anon,authenticated;
create trigger guard_ordinary_buy_now_order_binding before update on public.ordinary_buy_now_orders
  for each row execute function public.guard_ordinary_buy_now_order_binding();

alter table public.sneaker_listings add column ordinary_buy_now boolean not null default false;
alter table public.sneaker_listings add constraint ordinary_buy_now_only_fixed_price check (
  not ordinary_buy_now or (not is_official and not is_dropship and listing_type='buy_now'
    and listing_group_id is null and storefront_duration_seconds is null
    and product_category='sneakers' and stream_id is null and ends_at is null and high_bidder_id is null
    and buy_now_cents is null and not live_auto_payment)
);

create function public.guard_ordinary_buy_now_marker() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.ordinary_buy_now and current_user<>'service_role' then raise exception 'Ordinary buy-now registration is server-only'; end if;
  elsif new.ordinary_buy_now is distinct from old.ordinary_buy_now then
    raise exception 'This listing cannot change its purchase lane';
  end if;
  return new;
end $$;
revoke all on function public.guard_ordinary_buy_now_marker() from public,anon,authenticated;
create trigger guard_ordinary_buy_now_marker before insert or update of ordinary_buy_now on public.sneaker_listings
  for each row execute function public.guard_ordinary_buy_now_marker();

-- Runs under the listing-row lock also used by reservations and settlement.
-- Sold transitions and audited moderation may still reconcile verified money;
-- an ordinary seller cannot swap listing content or remove reserved stock.
create function public.guard_ordinary_buy_now_reserved_listing() returns trigger
language plpgsql security definer set search_path='' as $$
declare reserved public.ordinary_buy_now_orders;
begin
  select * into reserved from public.ordinary_buy_now_orders where listing_id=old.id and state<>'void';
  if reserved.id is null then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  if tg_op='UPDATE' then
    if old.status='active' and new.status='sold' and reserved.paid_at is not null
      and (to_jsonb(new)-'status')=(to_jsonb(old)-'status') then return new; end if;
    if new.moderated_at is distinct from old.moderated_at
      and (to_jsonb(new)-'moderated_at')=(to_jsonb(old)-'moderated_at') then return new; end if;
  end if;
  raise exception 'This listing has a checkout in progress or has already sold';
end $$;
revoke all on function public.guard_ordinary_buy_now_reserved_listing() from public,anon,authenticated;
create trigger guard_ordinary_buy_now_reserved_listing before update or delete on public.sneaker_listings
  for each row when (old.ordinary_buy_now) execute function public.guard_ordinary_buy_now_reserved_listing();

-- A bookmarked legacy checkout must not sell stock in the ordinary lane.
create function public.guard_ordinary_buy_now_legacy_order() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.sneaker_listings where id=new.listing_id and ordinary_buy_now;
  if found then raise exception 'Use ordinary Buy Now checkout for this listing'; end if;
  return new;
end $$;
revoke all on function public.guard_ordinary_buy_now_legacy_order() from public,anon,authenticated;
create trigger guard_ordinary_buy_now_legacy_order before insert on public.orders
  for each row when (new.listing_id is not null) execute function public.guard_ordinary_buy_now_legacy_order();

create function public.reserve_ordinary_buy_now(p_listing uuid,p_buyer uuid,p_livemode boolean)
returns public.ordinary_buy_now_orders language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  seller public.ordinary_buy_now_sellers;
  purchase public.ordinary_buy_now_orders;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or not item.ordinary_buy_now or item.status<>'active' or item.seller_id=p_buyer
    or not public.marketplace_listing_allows_new_trade(p_listing,p_buyer)
    or public.marketplace_user_trade_restricted(item.seller_id) or public.marketplace_user_trade_restricted(p_buyer)
    or not exists(select 1 from public.marketplace_profiles where id=p_buyer) then
    raise exception 'This listing is unavailable';
  end if;

  select * into seller from public.ordinary_buy_now_sellers where user_id=item.seller_id for share;
  if not coalesce(seller.ready,false) or seller.livemode is distinct from p_livemode then
    raise exception 'This seller is not ready to accept payment';
  end if;

  -- A reservation with even an uncertain Stripe request is not freed by time
  -- alone. A late paid webhook must never create a second sold pair.
  update public.ordinary_buy_now_orders set state='void'
    where listing_id=p_listing and state='reserved' and session_started_at is null
      and session_id is null and expires_at<=clock_timestamp();

  select * into purchase from public.ordinary_buy_now_orders where listing_id=p_listing and state<>'void' for update;
  if purchase.id is not null then
    if purchase.buyer_id=p_buyer and purchase.state='reserved'
      and purchase.livemode=p_livemode and purchase.destination=seller.stripe_account_id
      and purchase.hold_reason is null and purchase.expires_at>clock_timestamp() then return purchase; end if;
    raise exception 'This pair already has a checkout in progress';
  end if;

  insert into public.ordinary_buy_now_orders(listing_id,buyer_id,seller_id,destination,total_cents,livemode,title)
  values(item.id,p_buyer,item.seller_id,seller.stripe_account_id,item.price_cents,p_livemode,
    trim(item.brand||' '||item.model_name)) returning * into purchase;
  return purchase;
end $$;

create function public.settle_ordinary_buy_now(p_order uuid,p_session text,p_intent text,p_charge text,p_shipping jsonb default null)
returns public.ordinary_buy_now_orders language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  purchase public.ordinary_buy_now_orders;
  item_id uuid;
  hold text;
begin
  select listing_id into item_id from public.ordinary_buy_now_orders where id=p_order;
  select * into item from public.sneaker_listings where id=item_id for update;
  select * into purchase from public.ordinary_buy_now_orders where id=p_order for update;
  if purchase.id is null or purchase.session_id is null or purchase.session_id is distinct from p_session
    or p_intent is null or p_charge is null or purchase.state='void' then
    raise exception 'No matching ordinary checkout session';
  end if;
  if purchase.paid_at is not null then
    if purchase.intent_id=p_intent and purchase.charge_id=p_charge then return purchase; end if;
    raise exception 'Payment conflicts with the recorded ordinary order';
  end if;

  -- Record authoritative payment even if a takedown raced the webhook.
  -- Hold transfer and require refund/manual resolution rather than losing a sale.
  hold:=purchase.hold_reason;
  if item.id is null or not item.ordinary_buy_now or item.status<>'active'
    or item.seller_id<>purchase.seller_id
    or not public.marketplace_listing_allows_new_trade(item_id,purchase.buyer_id)
    or public.marketplace_user_trade_restricted(purchase.seller_id)
    or public.marketplace_user_trade_restricted(purchase.buyer_id) then
    hold:=coalesce(hold,'listing-restricted-after-checkout');
  end if;

  update public.ordinary_buy_now_orders set
    state=case when hold is null then 'paid' else 'blocked' end,hold_reason=hold,
    paid_at=clock_timestamp(),intent_id=p_intent,charge_id=p_charge,shipping=p_shipping
    where id=p_order returning * into purchase;
  if item.id is not null and item.ordinary_buy_now and item.status='active' then
    update public.sneaker_listings set status='sold' where id=item.id;
  end if;
  return purchase;
end $$;

create function public.void_ordinary_buy_now(p_order uuid,p_session text)
returns public.ordinary_buy_now_orders language plpgsql security invoker set search_path='' as $$
declare purchase public.ordinary_buy_now_orders;
begin
  select * into purchase from public.ordinary_buy_now_orders where id=p_order for update;
  if purchase.id is null or p_session is null or purchase.session_id is distinct from p_session then
    raise exception 'No matching ordinary checkout session';
  end if;
  if purchase.state='reserved' and purchase.paid_at is null and purchase.hold_reason is null then
    update public.ordinary_buy_now_orders set state='void' where id=p_order returning * into purchase;
  end if;
  return purchase;
end $$;

-- The first worker gets the claim; any uncertain network outcome must be
-- reconciled with Stripe before another attempt, including after key expiry.
create function public.claim_ordinary_buy_now_transfer(p_order uuid)
returns public.ordinary_buy_now_orders language plpgsql security invoker set search_path='' as $$
declare purchase public.ordinary_buy_now_orders;
begin
  update public.ordinary_buy_now_orders o set transfer_started_at=clock_timestamp()
  where o.id=p_order and o.state='paid' and o.hold_reason is null and o.pickup_at is not null
    and o.pickup_at<=clock_timestamp() and o.pickup_at>clock_timestamp()-interval '7 days'
    and o.transfer_started_at is null and o.transfer_id is null
    and public.marketplace_listing_allows_new_trade(o.listing_id,o.buyer_id)
    and not public.marketplace_user_trade_restricted(o.seller_id)
    and not public.marketplace_user_trade_restricted(o.buyer_id)
    and exists(select 1 from public.ordinary_buy_now_sellers s where s.user_id=o.seller_id
      and s.ready and s.livemode=o.livemode and s.stripe_account_id=o.destination)
  returning * into purchase;
  return purchase;
end $$;

revoke all on function public.reserve_ordinary_buy_now(uuid,uuid,boolean),
  public.settle_ordinary_buy_now(uuid,text,text,text,jsonb),public.void_ordinary_buy_now(uuid,text),
  public.claim_ordinary_buy_now_transfer(uuid) from public,anon,authenticated;
grant execute on function public.reserve_ordinary_buy_now(uuid,uuid,boolean),
  public.settle_ordinary_buy_now(uuid,text,text,text,jsonb),public.void_ordinary_buy_now(uuid,text),
  public.claim_ordinary_buy_now_transfer(uuid) to service_role;

commit;
