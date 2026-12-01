alter table public.orders
  add column buyer_email text,
  add column checkout_buyer_name text,
  add column sneaker_title text,
  add column sneaker_size numeric(4,1),
  add column sneaker_size_system text,
  add column sneaker_photo text,
  add column shipping_carrier text,
  add column tracking_number text,
  add column shipped_at timestamptz,
  add column delivered_at timestamptz,
  drop constraint orders_status_check,
  add constraint orders_status_check
    check (status in ('pending','expired','paid','awaiting_shipment','shipped','delivered')),
  add constraint orders_fulfillment_check check (
    (status in ('shipped','delivered')) = (shipped_at is not null)
    and (status = 'delivered') = (delivered_at is not null)
    and (shipped_at is null or (shipping_carrier is not null and tracking_number is not null))
    and (delivered_at is null or delivered_at >= shipped_at)
  );

drop index public.one_order;
create unique index one_order on public.orders(listing_id)
  where status in ('pending','paid','awaiting_shipment','shipped','delivered');
create index orders_buyer_history on public.orders(buyer_id, created_at desc);
create index orders_seller_history on public.orders(seller_id, created_at desc);

-- Keep payment identifiers and Checkout contact details out of the participant API.
revoke all on public.orders from public, anon, authenticated;
grant select (id, listing_id, buyer_id, seller_id, amount_cents, status, created_at,
  sneaker_title, sneaker_size, sneaker_size_system, sneaker_photo, shipping_carrier, tracking_number,
  shipped_at, delivered_at) on public.orders to authenticated;

update public.orders o set sneaker_title = concat_ws(' ', s.brand, s.model_name),
  sneaker_size = s.us_size, sneaker_size_system = s.size_system, sneaker_photo = s.photo_urls[1]
from public.sneaker_listings s where s.id = o.listing_id and o.status = 'paid';

create function public.seller_order_addresses()
returns table (order_id uuid, shipping jsonb)
language sql stable security definer set search_path = '' as $$
  select o.id, o.shipping
  from public.orders o
  where o.seller_id = (select auth.uid()) and o.shipping is not null
    and o.status in ('paid','awaiting_shipment','shipped','delivered')
$$;
revoke all on function public.seller_order_addresses() from public, anon, authenticated;
grant execute on function public.seller_order_addresses() to authenticated;

create function public.complete_order_checkout(
  p_order uuid, p_session text, p_amount integer, p_shipping jsonb,
  p_buyer_name text, p_email text
) returns void language plpgsql set search_path = '' as $$
declare
  purchase public.orders;
  item public.sneaker_listings;
begin
  select * into purchase from public.orders where id = p_order for update;
  if not found or purchase.amount_cents is distinct from p_amount
    or nullif(p_session, '') is null
    or (purchase.stripe_session_id is not null and purchase.stripe_session_id <> p_session)
    or purchase.status not in ('pending','paid','awaiting_shipment','shipped','delivered') then
    raise exception 'Order mismatch';
  end if;
  if purchase.status in ('awaiting_shipment','shipped','delivered') then return; end if;
  select * into item from public.sneaker_listings where id = purchase.listing_id;
  update public.orders set
    status = 'awaiting_shipment',
    stripe_session_id = p_session,
    shipping = coalesce(p_shipping, purchase.shipping),
    buyer_email = p_email,
    checkout_buyer_name = p_buyer_name,
    sneaker_title = coalesce(nullif(concat_ws(' ', item.brand, item.model_name), ''), purchase.sneaker_title),
    sneaker_size = coalesce(item.us_size, purchase.sneaker_size),
    sneaker_size_system = coalesce(item.size_system, purchase.sneaker_size_system),
    sneaker_photo = coalesce(item.photo_urls[1], purchase.sneaker_photo)
  where id = p_order;
  update public.sneaker_listings set status = 'sold' where id = purchase.listing_id;
end $$;
revoke all on function public.complete_order_checkout(uuid,text,integer,jsonb,text,text) from public, anon, authenticated;
grant execute on function public.complete_order_checkout(uuid,text,integer,jsonb,text,text) to service_role;

-- Permit in-flight legacy webhook deliveries and make replays safe after the release.
create or replace function public.complete_checkout(p_order uuid,p_session text,p_amount integer,p_shipping jsonb)
returns void language plpgsql set search_path = '' as $$
declare listing uuid;
begin
  update public.orders o set status='paid', stripe_session_id=p_session, shipping=coalesce(p_shipping,o.shipping),
    sneaker_title=coalesce(o.sneaker_title,(select concat_ws(' ',s.brand,s.model_name) from public.sneaker_listings s where s.id=o.listing_id)),
    sneaker_size=coalesce(o.sneaker_size,(select s.us_size from public.sneaker_listings s where s.id=o.listing_id)),
    sneaker_size_system=coalesce(o.sneaker_size_system,(select s.size_system from public.sneaker_listings s where s.id=o.listing_id)),
    sneaker_photo=coalesce(o.sneaker_photo,(select s.photo_urls[1] from public.sneaker_listings s where s.id=o.listing_id))
  where id=p_order and amount_cents=p_amount and (stripe_session_id is null or stripe_session_id=p_session)
    and status in ('pending','paid') returning listing_id into listing;
  if found then
    update public.sneaker_listings set status='sold' where id=listing;
  elsif not exists (select 1 from public.orders where id=p_order and stripe_session_id=p_session
    and amount_cents=p_amount and status in ('awaiting_shipment','shipped','delivered')) then
    raise exception 'Order mismatch';
  end if;
end $$;

create function public.ship_order(p_order uuid, p_carrier text, p_tracking text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_tracking is null or not coalesce(case p_carrier
    when 'USPS' then p_tracking ~ '^(9[0-9]{19,21}|[0-9]{20}|[A-Z]{2}[0-9]{9}[A-Z]{2})$'
    when 'UPS' then p_tracking ~ '^(1Z[A-Z0-9]{16}|[0-9]{9}|[0-9]{12}|T[0-9]{10})$'
    when 'FedEx' then p_tracking ~ '^([0-9]{12}|[0-9]{15}|[0-9]{20}|[0-9]{22})$'
    when 'Other' then p_tracking ~ '^[A-Z0-9][A-Z0-9-]{4,38}[A-Z0-9]$' and p_tracking ~ '[0-9]'
    else false end, false) then
    raise exception using errcode = '22023', message = 'Enter a valid tracking number for the selected carrier.';
  end if;
  update public.orders set status = 'shipped', shipping_carrier = p_carrier,
    tracking_number = p_tracking, shipped_at = now()
  where id = p_order and seller_id = (select auth.uid()) and status in ('paid','awaiting_shipment')
    and nullif(shipping->'address'->>'line1', '') is not null
    and nullif(shipping->'address'->>'country', '') is not null;
  return found;
end $$;

create function public.confirm_order_delivery(p_order uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update public.orders set status = 'delivered', delivered_at = clock_timestamp()
  where id = p_order and buyer_id = (select auth.uid()) and status = 'shipped';
  return found;
end $$;
revoke all on function public.ship_order(uuid,text,text), public.confirm_order_delivery(uuid)
  from public, anon, authenticated;
grant execute on function public.ship_order(uuid,text,text), public.confirm_order_delivery(uuid) to authenticated;

alter policy participant_messages on public.order_messages using (
  exists (select 1 from public.orders o where o.id=order_id
    and o.status in ('paid','awaiting_shipment','shipped','delivered')
    and (select auth.uid()) in (o.buyer_id,o.seller_id))
);
alter policy participant_message_insert on public.order_messages with check (
  author_id=(select auth.uid()) and exists (select 1 from public.orders o where o.id=order_id
    and o.status in ('paid','awaiting_shipment','shipped','delivered')
    and (select auth.uid()) in (o.buyer_id,o.seller_id))
);
alter policy buyer_claim_insert on public.refund_cases with check (
  exists (select 1 from public.orders o where o.id=order_id
    and o.status in ('paid','awaiting_shipment','shipped','delivered') and o.buyer_id=(select auth.uid()))
);

create or replace function public.submit_seller_review(p_order uuid,p_rating integer,p_body text)
returns void language plpgsql security definer set search_path='' as $$
declare purchase public.orders;
begin
  select * into purchase from public.orders where id=p_order
    and status in ('paid','awaiting_shipment','shipped','delivered')
    and buyer_id=auth.uid() and seller_id<>buyer_id;
  if not found then raise exception 'A paid purchase from this seller is required'; end if;
  insert into public.seller_reviews(order_id,seller_id,rating,body,test_purchase)
    values(purchase.id,purchase.seller_id,p_rating,trim(p_body),coalesce(left(purchase.stripe_session_id,8) <> 'cs_live_',true));
end $$;

create or replace function public.admin_metrics() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object(
 'users',(select count(*) from auth.users),
 'sellers',(select count(*) from public.marketplace_profiles where seller_verified),
 'today',(select count(*) from auth.users where created_at>=date_trunc('day',now())),
 'week',(select count(*) from auth.users where created_at>=now()-interval '7 days'),
 'month',(select count(*) from auth.users where created_at>=now()-interval '30 days'),
 'paid',(select count(*) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered')),
 'gross',(select coalesce(sum(amount_cents),0) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered')),
 'fees',(select coalesce(sum(fee_cents),0) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered')),
 'pending',(select count(*) from public.orders where status='pending'),
 'failed',(select count(*) from public.orders where status in ('failed','expired','cancelled')),
 'views',(select count(*) from public.page_views),
 'sessions',(select count(distinct session_id) from public.page_views),
 'duration',(select coalesce(avg(seconds),0) from (select sum(duration_seconds) seconds from public.page_views group by session_id) s),
 'sources',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (select source as label,count(*) as value from public.page_views group by source) s),
 'pages',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (select path as label,count(*) as value from public.page_views group by path order by count(*) desc limit 10) s),
 'trend',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (select viewed_at::date::text as label,count(*) as value,count(distinct session_id) as visitors from public.page_views where viewed_at>=now()-interval '30 days' group by viewed_at::date order by viewed_at::date) s)
) $$;

create or replace function public.admin_terminal(p_range text) returns jsonb language sql stable security invoker set search_path='' as $$
with bounds as (select now() as finish, case p_range when '1H' then now()-interval '1 hour' when '24H' then now()-interval '24 hours' when '7D' then now()-interval '7 days' when '30D' then now()-interval '30 days' else least(now()-interval '1 day',coalesce((select min(created_at) from auth.users),now()),coalesce((select min(created_at) from public.orders),now()),coalesce((select min(viewed_at) from public.page_views),now())) end as start),
buckets as (select start+(finish-start)*i/60 as t,start+(finish-start)*(i+1)/60 as e from bounds cross join generate_series(0,59) i),
samples as (select b.t,b.e,g as sample from buckets b cross join lateral generate_series(b.t,b.e,(b.e-b.t)/4) g),
values_at as (select t,e,sample,(select count(distinct session_id) from public.page_views where viewed_at>sample-interval '75 seconds' and viewed_at<=sample) as traffic,(select count(*) from auth.users where created_at>=t and created_at<=sample and created_at<e) as signups,(select coalesce(sum(amount_cents),0)/100.0 from public.orders where status in ('paid','awaiting_shipment','shipped','delivered') and created_at>=t and created_at<=sample and created_at<e) as volume from samples),
candles as (select t, jsonb_build_object('open',(array_agg(traffic order by sample))[1],'high',max(traffic),'low',min(traffic),'close',(array_agg(traffic order by sample desc))[1]) traffic,jsonb_build_object('open',0,'high',max(signups),'low',0,'close',max(signups)) signups,jsonb_build_object('open',0,'high',max(volume),'low',0,'close',max(volume)) volume from values_at group by t),
recent as (select distinct on(session_id) session_id,path,viewed_at from public.page_views where viewed_at>now()-interval '75 seconds' order by session_id,viewed_at desc)
select jsonb_build_object('tracking',(select exists(select 1 from public.page_views)), 'online',(select count(*) from recent),'feed',(select coalesce(jsonb_agg(to_jsonb(r)),'[]') from (select path,viewed_at from recent order by viewed_at desc limit 20) r),'groups',(select coalesce(jsonb_object_agg(category,n),'{}') from (select case when path like '/live%' then 'Live rooms' when path like '/marketplace/%' or path like '/listing%' then 'Listings' when path='/marketplace' then 'Marketplace' else 'Other' end category,count(*) n from recent group by 1) s),'points',(select coalesce(jsonb_agg(to_jsonb(c) order by t),'[]') from candles c)) $$;

create or replace function public.hide_library_photo(seller uuid, photo_path text, photo_url text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.sneaker_listings listing
    where listing.seller_id = seller
      and listing.photo_urls @> array[photo_url]
      and (
        listing.status = 'active'
        or exists (
          select 1 from public.orders purchase
          where purchase.listing_id = listing.id and purchase.status in ('paid','awaiting_shipment','shipped','delivered')
        )
      )
  ) then
    return false;
  end if;

  insert into public.hidden_library_photos (seller_id, path)
  values (seller, photo_path)
  on conflict (seller_id, path) do nothing;
  return true;
end;
$$;
