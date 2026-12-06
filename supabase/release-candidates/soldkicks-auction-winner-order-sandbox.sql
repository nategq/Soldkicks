-- Apply only to SoldKicks Sandbox, after the winner-charge Sandbox candidate.
begin;
do $$ begin
  if to_regclass('soldkicks_winner_qa.rounds') is null or to_regclass('soldkicks_direct_qa.fixtures') is null
    then raise exception 'Winner orders require isolated SoldKicks QA schemas'; end if;
end $$;

create table soldkicks_winner_qa.order_fixtures (
  round_id uuid primary key references soldkicks_winner_qa.rounds(id),
  listing_id uuid not null references public.sneaker_listings(id),
  active boolean not null default true
);
create unique index winner_order_sole_active_fixture on soldkicks_winner_qa.order_fixtures(listing_id) where active;

create table soldkicks_winner_qa.shipping_consents (
  seller_account text not null,
  buyer_id uuid not null,
  consent_id uuid not null,
  shipping jsonb not null,
  primary key(seller_account,buyer_id,consent_id),
  foreign key(seller_account,buyer_id) references soldkicks_winner_qa.consents(seller_account,buyer_id)
);

create table soldkicks_winner_qa.order_snapshots (
  round_id uuid primary key references soldkicks_winner_qa.order_fixtures(round_id),
  bid_id uuid not null,
  buyer_id uuid not null,
  shipping jsonb not null,
  foreign key(round_id,bid_id) references soldkicks_winner_qa.bids(round_id,id)
);

create table soldkicks_winner_qa.paid_orders (
  round_id uuid primary key references soldkicks_winner_qa.order_snapshots(round_id),
  order_id uuid not null unique references public.orders(id),
  intent_id text not null unique check(intent_id ~ '^pi_[A-Za-z0-9_]{4,120}$'),
  event_id text not null unique check(event_id ~ '^evt_[A-Za-z0-9_]{4,120}$')
);

-- Test the same paired notification payload identities without sending any email.
create table soldkicks_winner_qa.notice_outbox (
  order_id uuid not null references soldkicks_winner_qa.paid_orders(order_id),
  kind text not null check(kind in ('buyer-order-paid','seller-new-sale')),
  recipient_id uuid not null references public.marketplace_profiles(id),
  created_at timestamptz not null default clock_timestamp(),
  primary key(order_id,kind)
);
alter table soldkicks_winner_qa.order_fixtures enable row level security;
alter table soldkicks_winner_qa.shipping_consents enable row level security;
alter table soldkicks_winner_qa.order_snapshots enable row level security;
alter table soldkicks_winner_qa.paid_orders enable row level security;
alter table soldkicks_winner_qa.notice_outbox enable row level security;
revoke all on soldkicks_winner_qa.order_fixtures,soldkicks_winner_qa.shipping_consents,
  soldkicks_winner_qa.order_snapshots,soldkicks_winner_qa.paid_orders,soldkicks_winner_qa.notice_outbox
from public,anon,authenticated,service_role;

create function soldkicks_winner_qa.order_shipping_ok(shipping jsonb)
returns boolean language sql immutable set search_path='' as $$
select case when jsonb_typeof(shipping)='object' and jsonb_typeof(shipping->'address')='object' then coalesce(
  shipping - array['name','address'] = '{}'::jsonb and jsonb_typeof(shipping->'name')='string'
  and char_length(btrim(shipping->>'name')) between 1 and 120
  and (shipping->'address') - array['line1','line2','city','state','postal_code','country'] = '{}'::jsonb
  and jsonb_typeof(shipping->'address'->'line1')='string'
  and char_length(btrim(shipping->'address'->>'line1')) between 1 and 150
  and (not (shipping->'address' ? 'line2') or
    (jsonb_typeof(shipping->'address'->'line2')='string' and char_length(shipping->'address'->>'line2')<=100))
  and jsonb_typeof(shipping->'address'->'city')='string'
  and char_length(btrim(shipping->'address'->>'city')) between 1 and 100
  and jsonb_typeof(shipping->'address'->'state')='string'
  and shipping->'address'->>'state' ~ '^[A-Z]{2}$'
  and jsonb_typeof(shipping->'address'->'postal_code')='string'
  and shipping->'address'->>'postal_code' ~ '^\d{5}(-\d{4})?$'
  and shipping->'address'->>'country' = 'US',false) else false end
$$;
revoke all on function soldkicks_winner_qa.order_shipping_ok(jsonb) from public,anon,authenticated,service_role;

-- Existing legacy checkout routes must never create a second charge for an auction fixture.
create function soldkicks_winner_qa.fence_order_insert()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from soldkicks_winner_qa.order_fixtures f where f.listing_id=new.listing_id)
    and (new.stripe_payment_intent_id is null or
      current_setting('soldkicks.winner_order_intent',true) is distinct from new.stripe_payment_intent_id
      or new.payment_livemode is distinct from false or new.status<>'awaiting_shipment')
  then raise exception 'Auction Sandbox listing uses the winner settlement route'; end if;
  return new;
end $$;
revoke all on function soldkicks_winner_qa.fence_order_insert() from public,anon,authenticated,service_role;
create trigger fence_winner_qa_order_insert before insert on public.orders for each row
  execute function soldkicks_winner_qa.fence_order_insert();

-- Freeze the orderable listing snapshot once a charge is in flight. Only the
-- verified settlement can set the sale status. No broadcast row is updated.
create function soldkicks_winner_qa.fence_listing_charge()
returns trigger language plpgsql security definer set search_path='' as $$
declare wanted_intent text;
begin
  select r.intent_id into wanted_intent from soldkicks_winner_qa.order_fixtures f
    join soldkicks_winner_qa.rounds r on r.id=f.round_id where f.listing_id=old.id and f.active and r.state='charging';
  if not found then return new; end if;
  if old.seller_id is distinct from new.seller_id or old.is_official is distinct from new.is_official or
    old.is_dropship is distinct from new.is_dropship or old.listing_type is distinct from new.listing_type or
    old.model_name is distinct from new.model_name or old.brand is distinct from new.brand or
    old.us_size is distinct from new.us_size or old.size_system is distinct from new.size_system or
    old.photo_urls is distinct from new.photo_urls or (old.status is distinct from new.status and
      (new.status<>'sold' or wanted_intent is null or
       current_setting('soldkicks.winner_order_intent',true) is distinct from wanted_intent))
    then raise exception 'Auction listing has a payment in progress'; end if;
  return new;
end $$;
revoke all on function soldkicks_winner_qa.fence_listing_charge() from public,anon,authenticated,service_role;
create trigger fence_winner_qa_listing_charge before update on public.sneaker_listings for each row
  execute function soldkicks_winner_qa.fence_listing_charge();

create function soldkicks_winner_qa.order_transition()
returns trigger language plpgsql security definer set search_path='' as $$
declare f soldkicks_winner_qa.order_fixtures; b soldkicks_winner_qa.bids; listing public.sneaker_listings;
  s soldkicks_winner_qa.order_snapshots; address jsonb; new_order uuid;
  event_id text := current_setting('soldkicks.winner_event',true);
  authorized_intent text := current_setting('soldkicks.winner_order_intent',true);
begin
  if new.state=old.state then return new; end if;
  select * into f from soldkicks_winner_qa.order_fixtures where round_id=new.id for update;
  if not found then return new; end if; -- Ledger-only QA tests remain separate.
  if new.state in ('charging','paid','failed','canceled','closed') then
    select * into listing from public.sneaker_listings where id=f.listing_id for update;
    if not found or not f.active or listing.is_official or listing.is_dropship or listing.seller_id<>new.seller_id
      or coalesce(listing.model_name,'') not like 'Sandbox QA Auction %' or listing.listing_type<>'live_auction'
      then raise exception 'Auction order fixture is not eligible'; end if;
  end if;
  if new.state='charging' then
    if listing.status<>'active' or exists(select 1 from public.orders where listing_id=listing.id and status<>'expired')
      then raise exception 'Auction stock is not available'; end if;
    select * into b from soldkicks_winner_qa.bids where round_id=new.id and id=new.top_bid;
    if not found or b.buyer_id=new.seller_id then raise exception 'Auction winning bid missing'; end if;
    select c.shipping into address from soldkicks_winner_qa.shipping_consents c
      where c.seller_account=new.seller_account and c.buyer_id=b.buyer_id and c.consent_id=b.consent_id;
    if not soldkicks_winner_qa.order_shipping_ok(address) then raise exception 'Winner shipping was not confirmed'; end if;
    insert into soldkicks_winner_qa.order_snapshots(round_id,bid_id,buyer_id,shipping)
      values(new.id,b.id,b.buyer_id,address);
  elsif new.state='paid' then
    if old.state<>'charging' or new.intent_id is null or new.intent_id is distinct from authorized_intent or
        coalesce(event_id,'') !~ '^evt_[A-Za-z0-9_]{4,120}$' or listing.status<>'active'
      then raise exception 'Verified auction payment required'; end if;
    select * into s from soldkicks_winner_qa.order_snapshots where round_id=new.id and bid_id=new.top_bid;
    if not found then raise exception 'Auction order snapshot missing'; end if;
    select * into b from soldkicks_winner_qa.bids where id=s.bid_id and round_id=new.id and buyer_id=s.buyer_id;
    if not found then raise exception 'Auction winning bid changed'; end if;
    insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
      checkout_expires_at,status,shipping,checkout_buyer_name,payment_livemode,is_official,is_dropship,
      stripe_payment_intent_id,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
      values(listing.id,b.buyer_id,listing.seller_id,b.amount_cents,((b.amount_cents*7+50)/100),new.seller_account,
        clock_timestamp(),'awaiting_shipment',s.shipping,s.shipping->>'name',false,false,false,new.intent_id,
        concat_ws(' ',listing.brand,listing.model_name),listing.us_size,listing.size_system,listing.photo_urls[1])
      returning id into new_order;
    insert into soldkicks_winner_qa.paid_orders(round_id,order_id,intent_id,event_id)
      values(new.id,new_order,new.intent_id,event_id);
    insert into soldkicks_winner_qa.notice_outbox(order_id,kind,recipient_id)
      values(new_order,'buyer-order-paid',b.buyer_id),(new_order,'seller-new-sale',listing.seller_id);
    update public.sneaker_listings set status='sold' where id=listing.id;
    update soldkicks_winner_qa.order_fixtures set active=false where round_id=new.id;
  elsif new.state in ('failed','canceled','closed') then
    update soldkicks_winner_qa.order_fixtures set active=false where round_id=new.id;
    if new.state='failed' and new.relist_id is not null then
      insert into soldkicks_winner_qa.order_fixtures(round_id,listing_id) values(new.relist_id,listing.id);
    end if;
  end if;
  return new;
end $$;
revoke all on function soldkicks_winner_qa.order_transition() from public,anon,authenticated,service_role;
create trigger warehouse_winner_qa_order before update of state on soldkicks_winner_qa.rounds
  for each row execute function soldkicks_winner_qa.order_transition();

create function public.soldkicks_winner_order_qa(op text,arg jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  r soldkicks_winner_qa.rounds; f soldkicks_winner_qa.order_fixtures; b soldkicks_winner_qa.bids;
  listing public.sneaker_listings; saved soldkicks_winner_qa.consents; result jsonb; paid_order uuid;
  account text := arg->>'sellerAccountId';
  buyer uuid := (arg->>'actorId')::uuid; consent uuid := (arg->>'consentId')::uuid;
  rid uuid := (arg->>'roundId')::uuid; lid uuid := (arg->>'listingId')::uuid;
  event_id text := arg->>'eventId'; intent text := arg->>'intentId';
begin
  if op in ('shipping','bid_shipping') then
    select * into saved from soldkicks_winner_qa.consents where seller_account=account and buyer_id=buyer for share;
    if not found or saved.consent_id is distinct from consent or saved.session_id is null or saved.accepted_at is null
      then return null; end if;
    if op='bid_shipping' then
      return to_jsonb(exists(select 1 from soldkicks_winner_qa.shipping_consents
        where seller_account=account and buyer_id=buyer and consent_id=consent));
    end if;
    if not soldkicks_winner_qa.order_shipping_ok(arg->'shipping') then return null; end if;
    insert into soldkicks_winner_qa.shipping_consents(seller_account,buyer_id,consent_id,shipping)
      values(account,buyer,consent,arg->'shipping') on conflict do nothing;
    return to_jsonb(exists(select 1 from soldkicks_winner_qa.shipping_consents
      where seller_account=account and buyer_id=buyer and consent_id=consent and shipping=arg->'shipping'));
  end if;
  select * into r from soldkicks_winner_qa.rounds where id=rid for update;
  if not found or r.seller_account is distinct from account then return null; end if;
  select * into f from soldkicks_winner_qa.order_fixtures where round_id=rid;
  if op='fixture' then
    return to_jsonb(f.round_id is not null);
  elsif op='bind' then
    if buyer is distinct from r.seller_id or r.state<>'open' or r.top_bid is not null then return null; end if;
    select * into listing from public.sneaker_listings where id=lid for update;
    if not found or listing.status<>'active' or listing.is_official or listing.is_dropship
      or listing.seller_id<>r.seller_id or coalesce(listing.model_name,'') not like 'Sandbox QA Auction %'
      or listing.listing_type<>'live_auction'
      or exists(select 1 from public.orders where listing_id=lid and status<>'expired')
      then return null; end if;
    insert into soldkicks_winner_qa.order_fixtures(round_id,listing_id) values(rid,lid) on conflict do nothing;
    return to_jsonb(exists(select 1 from soldkicks_winner_qa.order_fixtures where round_id=rid and listing_id=lid and active));
  elsif op='paid' then
    if f.round_id is null or r.state not in ('charging','paid') or r.intent_id is null or r.intent_id is distinct from intent
      or r.top_bid is distinct from (arg->>'bidId')::uuid or r.claim_key is distinct from (arg->>'claimKey')::uuid
      or coalesce(event_id,'') !~ '^evt_[A-Za-z0-9_]{4,120}$' then return null; end if;
    select * into b from soldkicks_winner_qa.bids where id=r.top_bid and round_id=r.id;
    if not found or b.amount_cents is distinct from (arg->>'amountCents')::int or
      ((b.amount_cents*7+50)/100) is distinct from (arg->>'feeCents')::int then return null; end if;
    perform set_config('soldkicks.winner_order_intent',intent,true);
    perform set_config('soldkicks.winner_event',event_id,true);
    result := public.soldkicks_winner_charge_qa('settle',arg || jsonb_build_object('outcome','paid'));
    perform set_config('soldkicks.winner_order_intent','',true);
    perform set_config('soldkicks.winner_event','',true);
    select order_id into paid_order from soldkicks_winner_qa.paid_orders where round_id=rid;
    if paid_order is null or result is null or result->>'state' not in ('paid','duplicate') then return null; end if;
    return result || jsonb_build_object('orderId',paid_order);
  end if;
  return null;
end $$;
revoke all on function public.soldkicks_winner_order_qa(text,jsonb) from public,anon,authenticated;
grant execute on function public.soldkicks_winner_order_qa(text,jsonb) to service_role;
commit;
