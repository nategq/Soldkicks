begin;
set local lock_timeout='5s';

-- This ledger is separate from Live holds, Official Drops, orders and Stripe Connect.
create table public.storefront_preview_bid_consents (
  bid_id bigint primary key references public.bids(id) on delete restrict,
  setup_intent_id text not null check (setup_intent_id ~ '^seti_[A-Za-z0-9]+$'),
  stripe_customer_id text not null check (stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  stripe_payment_method_id text not null check (stripe_payment_method_id ~ '^pm_[A-Za-z0-9]+$'),
  terms text not null default 'storefront-preview-auto-v1' check (terms='storefront-preview-auto-v1'),
  accepted_at timestamptz not null default clock_timestamp()
);

create table public.storefront_preview_settlements (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.sneaker_listings(id) on delete restrict,
  bid_id bigint not null references public.storefront_preview_bid_consents(bid_id) on delete restrict,
  buyer_id uuid not null references public.marketplace_profiles(id) on delete restrict,
  ordinal smallint not null check (ordinal in (1,2)),
  amount_cents integer not null check (amount_cents between 500 and 1000000),
  stripe_customer_id text not null check (stripe_customer_id ~ '^cus_[A-Za-z0-9]+$'),
  stripe_payment_method_id text not null check (stripe_payment_method_id ~ '^pm_[A-Za-z0-9]+$'),
  state text not null default 'pending' check (state in ('pending','processing','recovery_open','paid','expired')),
  stripe_intent_id text unique check (stripe_intent_id ~ '^pi_[A-Za-z0-9]+$'),
  stripe_intent_canceled_at timestamptz,
  recovery_session_id text unique check (recovery_session_id ~ '^cs_test_[A-Za-z0-9]+$'),
  recovery_until timestamptz,
  paid_intent_id text unique check (paid_intent_id ~ '^pi_[A-Za-z0-9]+$'),
  lease_token uuid,
  lease_until timestamptz,
  next_check_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  unique(listing_id,ordinal),
  unique(listing_id,buyer_id),
  check ((lease_token is null)=(lease_until is null)),
  check ((state='paid')=(paid_intent_id is not null)),
  check (ordinal=1 or stripe_intent_id is null),
  check (stripe_intent_canceled_at is null or stripe_intent_id is not null),
  check (state not in ('recovery_open','expired') or recovery_until is not null),
  check (state not in ('recovery_open','expired') or ordinal=2 or stripe_intent_canceled_at is not null),
  check (recovery_session_id is null or
    (recovery_until is not null and (ordinal=2 or stripe_intent_canceled_at is not null)))
);
create index storefront_preview_settlements_due
  on public.storefront_preview_settlements(next_check_at,created_at)
  where state in ('pending','processing','recovery_open');
create index storefront_preview_listings_due on public.sneaker_listings(ends_at,id)
  where storefront_starts_at is not null and high_bidder_id is not null;

alter table public.storefront_preview_bid_consents enable row level security;
alter table public.storefront_preview_settlements enable row level security;
revoke all on public.storefront_preview_bid_consents,public.storefront_preview_settlements from public,anon,authenticated;
grant select,insert on public.storefront_preview_bid_consents to service_role;
grant select,insert,update on public.storefront_preview_settlements to service_role;

-- Card and winner authorization belong to the exact accepted bid, not a mutable
-- default card or a previous auction. A grant failure rolls back the bid itself.
create function public.place_consented_storefront_bid(
  p_user uuid,p_listing uuid,p_amount_cents integer,p_setup_intent text,p_customer text,p_payment_method text
) returns public.bids language plpgsql security invoker set search_path='' as $$
declare placed public.bids;
begin
  -- The service has just retrieved the succeeded test SetupIntent and checked
  -- the active card. Do not race the asynchronous setup_intent webhook flag.
  update public.marketplace_profiles set has_payment_method=true
    where id=p_user and stripe_customer_id=p_customer;
  if not found then raise exception 'Complete storefront preview card setup first'; end if;
  placed:=public.place_storefront_bid(p_user,p_listing,p_amount_cents);
  insert into public.storefront_preview_bid_consents(bid_id,setup_intent_id,stripe_customer_id,stripe_payment_method_id)
  values(placed.id,p_setup_intent,p_customer,p_payment_method);
  return placed;
end $$;

create function public.prepare_storefront_preview_settlement(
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
  if item.id is null or item.storefront_starts_at is null or item.status<>'active'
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

create function public.claim_storefront_preview_settlement(p_attempt uuid,p_lease uuid)
returns public.storefront_preview_settlements
language sql volatile security invoker set search_path='' as $$
  update public.storefront_preview_settlements
  set lease_token=p_lease,lease_until=clock_timestamp()+interval '90 seconds',updated_at=clock_timestamp()
  where id=p_attempt and state not in ('paid','expired')
    and (lease_until is null or lease_until<=clock_timestamp())
  returning *
$$;

create function public.list_due_storefront_preview_settlements(p_limit integer default 8)
returns table(listing_id uuid)
language sql stable security invoker set search_path='' as $$
  with candidates as (
    select s.listing_id,s.next_check_at due
    from public.storefront_preview_settlements s
    where s.state not in ('paid','expired') and s.next_check_at<=statement_timestamp()
      and (s.lease_until is null or s.lease_until<=statement_timestamp())
    union all
    select l.id,l.ends_at
    from public.sneaker_listings l
    where l.storefront_starts_at is not null and l.status='active'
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

revoke all on function
  public.place_consented_storefront_bid(uuid,uuid,integer,text,text,text),
  public.prepare_storefront_preview_settlement(uuid,boolean,uuid),
  public.claim_storefront_preview_settlement(uuid,uuid),
  public.list_due_storefront_preview_settlements(integer) from public,anon,authenticated;
grant execute on function
  public.place_consented_storefront_bid(uuid,uuid,integer,text,text,text),
  public.prepare_storefront_preview_settlement(uuid,boolean,uuid),
  public.claim_storefront_preview_settlement(uuid,uuid),
  public.list_due_storefront_preview_settlements(integer) to service_role;

-- Keep the original relist guard, but conservatively refuse to relist a listing
-- while a test attempt still has an open payment path or was already test-paid.
create or replace function public.relist_storefront_bid(
  p_seller uuid,p_listing uuid,p_starts_at timestamptz,p_duration_seconds integer
)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  successor uuid;
  moment timestamptz;
  starts timestamptz;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  moment := clock_timestamp();
  if item.id is null or item.seller_id is distinct from p_seller or item.storefront_starts_at is null
     or item.status<>'active' then raise exception 'This storefront bid is unavailable'; end if;
  if item.ends_at>moment then raise exception 'Wait until the storefront bid has closed'; end if;
  if exists(select 1 from public.storefront_preview_settlements where listing_id=p_listing and state<>'expired')
    or (not exists(select 1 from public.storefront_preview_settlements where listing_id=p_listing)
      and item.ends_at>moment-interval '24 hours' and exists(
        select 1 from public.bids b join public.storefront_preview_bid_consents c on c.bid_id=b.id
        where b.listing_id=p_listing and b.bidder_id=item.high_bidder_id and b.amount_cents=item.high_bid_cents
      )) then
    raise exception 'Wait until the storefront preview payment is resolved before relisting';
  end if;
  if not exists(select 1 from public.marketplace_profiles where id=p_seller and seller_verified) then
    raise exception 'Complete seller verification before relisting';
  end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status not in ('expired','failed','cancelled')) then
    raise exception 'This listing already has a checkout or an order';
  end if;
  if exists(select 1 from public.sneaker_listings where storefront_relisted_from=p_listing) then
    raise exception 'This storefront bid has already been relisted';
  end if;
  if p_duration_seconds is null or p_duration_seconds not between 30 and 604800 then
    raise exception 'Choose a duration from 30 seconds to 7 days';
  end if;
  if p_starts_at is not null and (not pg_catalog.isfinite(p_starts_at) or p_starts_at<moment-interval '5 seconds') then
    raise exception 'Choose a start time in the future or start now';
  end if;
  starts := greatest(moment,p_starts_at);

  -- Copy merchandise, not bids, payments, ownership, or the old timer.
  insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,size_system,
    main_color,us_size,condition,box_status,photo_urls,listing_type,price_cents,status,
    description,retail_price_cents,product_category,apparel_size,storefront_starts_at,
    storefront_duration_seconds,ends_at,storefront_relisted_from)
  values(p_seller,item.brand,item.model_name,item.style_code_sku,item.size_system,
    item.main_color,item.us_size,item.condition,item.box_status,item.photo_urls,'timed_auction',
    item.price_cents,'active',item.description,item.retail_price_cents,item.product_category,
    item.apparel_size,starts,p_duration_seconds,starts+p_duration_seconds*interval '1 second',item.id)
  returning id into successor;
  return successor;
end $$;
commit;
