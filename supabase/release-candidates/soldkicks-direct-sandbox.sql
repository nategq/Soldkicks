-- Sandbox uorfkmptxsgwdkezacyc only. Never install in production.
-- Fixtures must be enrolled individually, by a database operator, before these RPCs accept them.
create schema soldkicks_direct_qa;
revoke all on schema soldkicks_direct_qa from public,anon,authenticated;
grant usage on schema soldkicks_direct_qa to service_role;
create table soldkicks_direct_qa.fixtures (
  listing_id uuid not null references public.sneaker_listings(id) on delete cascade,
  buyer_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  seller_account text not null check(seller_account ~ '^acct_[A-Za-z0-9]{4,100}$'),
  primary key(listing_id,buyer_id)
);
create table soldkicks_direct_qa.payments (
  order_id uuid primary key references public.orders(id),
  stripe_account text not null check(stripe_account ~ '^acct_[A-Za-z0-9]{4,100}$'),
  stripe_session text check(stripe_session ~ '^cs_test_[A-Za-z0-9]{4,120}$'),
  stripe_intent text check(stripe_intent ~ '^pi_[A-Za-z0-9_]{4,120}$'),
  unique(stripe_account,stripe_session),unique(stripe_account,stripe_intent)
);
create table soldkicks_direct_qa.refunds (
  order_id uuid not null references soldkicks_direct_qa.payments(order_id),
  stripe_refund text not null check(stripe_refund ~ '^re_[A-Za-z0-9_]{4,120}$'),
  amount_cents int not null check(amount_cents>0),
  state text not null check(state in ('succeeded','pending','failed','canceled')),
  primary key(order_id,stripe_refund)
);
alter table soldkicks_direct_qa.fixtures enable row level security;
alter table soldkicks_direct_qa.payments enable row level security;
alter table soldkicks_direct_qa.refunds enable row level security;
revoke all on all tables in schema soldkicks_direct_qa from public,anon,authenticated,service_role;
grant select on soldkicks_direct_qa.fixtures to service_role;
grant select,insert,update on soldkicks_direct_qa.payments,soldkicks_direct_qa.refunds to service_role;

create function soldkicks_direct_qa.snapshot(o public.orders,p soldkicks_direct_qa.payments)
returns jsonb language sql stable security invoker set search_path=''
as $$ select jsonb_build_object('id',o.id,'buyerId',o.buyer_id,'sellerAccountId',p.stripe_account,'listingType','buy_now',
 'currency','usd','isOfficial',false,'livemode',false,'feeCents',o.fee_cents,'totalCents',o.amount_cents,
 'status',case when o.status in ('paid','awaiting_shipment','shipped','delivered') then 'paid' else o.status end,
 'expiresAt',o.checkout_expires_at,'sessionId',p.stripe_session,'paymentIntentId',p.stripe_intent,'title',o.sneaker_title) $$;

-- Prevent legacy destination-charge handlers from binding or settling an enrolled QA order.
-- The scoped RPCs arm the fence only for the one order and current transaction.
create function soldkicks_direct_qa.protect_order() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from soldkicks_direct_qa.payments p where p.order_id=old.id) and (
    new.stripe_account_id is distinct from old.stripe_account_id or new.fee_cents is distinct from old.fee_cents or
    new.amount_cents is distinct from old.amount_cents or new.buyer_id is distinct from old.buyer_id or
    new.seller_id is distinct from old.seller_id or new.listing_id is distinct from old.listing_id or
    new.payment_livemode is distinct from old.payment_livemode or new.is_official is distinct from old.is_official or
    new.is_dropship is distinct from old.is_dropship or
    ((new.stripe_session_id is distinct from old.stripe_session_id or
      new.stripe_payment_intent_id is distinct from old.stripe_payment_intent_id or
      (old.status='pending' and new.status<>'pending')) and
      (current_user not in ('postgres','service_role') or
       current_setting('soldkicks.direct_qa_order',true) is distinct from old.id::text))
  ) then raise exception 'Scoped Direct Checkout order cannot use a legacy payment route'; end if;
  return new;
end $$;
create trigger protect_soldkicks_direct_qa_order before update on public.orders
for each row execute function soldkicks_direct_qa.protect_order();

create function public.soldkicks_direct_sandbox_reserve(p_buyer uuid,p_listing uuid,p_stripe_account text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare l public.sneaker_listings; o public.orders; p soldkicks_direct_qa.payments;
begin
  if not exists(select 1 from soldkicks_direct_qa.fixtures f
    where f.listing_id=p_listing and f.buyer_id=p_buyer and f.seller_account=p_stripe_account)
    then return null; end if;
  select * into l from public.sneaker_listings where id=p_listing for update;
  if not found or l.is_official or l.is_dropship or l.status<>'active' or l.listing_type<>'buy_now'
    or l.seller_id=p_buyer or l.stream_id is not null or l.listing_group_id is not null
    or l.storefront_duration_seconds is not null or l.model_name not like 'Sandbox QA Direct %'
    or l.price_cents not between 50 and 99999999
    or not public.marketplace_listing_allows_new_trade(l.id,p_buyer)
    or not exists(select 1 from public.marketplace_profiles s where s.id=l.seller_id and s.seller_verified
      and s.stripe_account_id=p_stripe_account and s.stripe_account_country='US')
    then return null; end if;
  select * into o from public.orders where listing_id=l.id and not is_official
    and status in ('pending','paid','awaiting_shipment','shipped','delivered') for update;
  if found then
    select * into p from soldkicks_direct_qa.payments where order_id=o.id;
    if not found or o.status<>'pending' or o.buyer_id<>p_buyer or o.payment_livemode is distinct from false
       or p.stripe_account<>p_stripe_account or o.checkout_expires_at<=clock_timestamp() then return null; end if;
    return soldkicks_direct_qa.snapshot(o,p);
  end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
    checkout_expires_at,payment_livemode,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
    values(l.id,p_buyer,l.seller_id,l.price_cents,round(l.price_cents*0.07),p_stripe_account,
      date_trunc('second',clock_timestamp()+interval '45 minutes'),false,
      concat_ws(' ',l.brand,l.model_name),l.us_size,l.size_system,l.photo_urls[1]) returning * into o;
  insert into soldkicks_direct_qa.payments(order_id,stripe_account)
    values(o.id,p_stripe_account) returning * into p;
  return soldkicks_direct_qa.snapshot(o,p);
end $$;

create function public.soldkicks_direct_sandbox_lookup(p_session text,p_stripe_account text)
returns jsonb language sql stable security invoker set search_path='' as $$
select soldkicks_direct_qa.snapshot(o,p) from soldkicks_direct_qa.payments p
join public.orders o on o.id=p.order_id
where p.stripe_session=p_session and p.stripe_account=p_stripe_account
and not o.is_official and not o.is_dropship and o.payment_livemode is false;
$$;

create function public.soldkicks_direct_sandbox_bind(p_order uuid,p_stripe_account text,p_session text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare o public.orders; p soldkicks_direct_qa.payments;
begin
  if p_session is null or p_session !~ '^cs_test_[A-Za-z0-9]{4,120}$' then return false; end if;
  select * into o from public.orders where id=p_order for update;
  if not found or o.is_official or o.is_dropship or o.payment_livemode is distinct from false
    or o.status<>'pending' or o.checkout_expires_at<=clock_timestamp() then return false; end if;
  select * into p from soldkicks_direct_qa.payments where order_id=p_order and stripe_account=p_stripe_account for update;
  if not found then return false; end if;
  if p.stripe_session is not null then return p.stripe_session=p_session and o.stripe_session_id=p_session; end if;
  if o.stripe_session_id is not null then return false; end if;
  update soldkicks_direct_qa.payments set stripe_session=p_session where order_id=p_order;
  perform set_config('soldkicks.direct_qa_order',p_order::text,true);
  update public.orders set stripe_session_id=p_session where id=p_order;
  perform set_config('soldkicks.direct_qa_order','',true);
  return true;
end $$;

create function public.soldkicks_direct_sandbox_complete(p_order uuid,p_stripe_account text,p_session text,p_intent text,p_shipping jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare o public.orders; p soldkicks_direct_qa.payments;
begin
  if p_intent is null or p_intent !~ '^pi_[A-Za-z0-9_]{4,120}$' then return false; end if;
  -- Always lock the listing before order and ledger, matching reserve().
  perform 1 from public.sneaker_listings where id=(select listing_id from public.orders where id=p_order) for update;
  select * into o from public.orders where id=p_order for update;
  if not found or o.is_official or o.is_dropship or o.payment_livemode is distinct from false
    or o.stripe_session_id is distinct from p_session then return false; end if;
  select * into p from soldkicks_direct_qa.payments
    where order_id=p_order and stripe_account=p_stripe_account and stripe_session=p_session for update;
  if not found then return false; end if;
  if p.stripe_intent is not null then return p.stripe_intent=p_intent and o.stripe_payment_intent_id=p_intent; end if;
  if o.status<>'pending' or o.stripe_payment_intent_id is not null then return false; end if;
  if p_shipping is null or jsonb_typeof(p_shipping)<>'object' or
    p_shipping->'address'->>'country' is distinct from 'US' or
    length(coalesce(p_shipping->'address'->>'line1','')) not between 1 and 200
    or pg_column_size(p_shipping)>4096 then return false; end if;
  update soldkicks_direct_qa.payments set stripe_intent=p_intent where order_id=p_order;
  perform set_config('soldkicks.direct_qa_order',p_order::text,true);
  update public.orders set stripe_payment_intent_id=p_intent where id=p_order;
  perform public.complete_order_checkout(p_order,p_session,o.amount_cents,p_shipping,left(p_shipping->>'name',160),null);
  perform set_config('soldkicks.direct_qa_order','',true);
  return true;
end $$;

create function public.soldkicks_direct_sandbox_expire(p_order uuid,p_stripe_account text,p_session text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare o public.orders; p soldkicks_direct_qa.payments;
begin
  -- Caller must have verified a signed expiration and fresh seller-scoped unpaid/expired state.
  perform 1 from public.sneaker_listings where id=(select listing_id from public.orders where id=p_order) for update;
  select * into o from public.orders where id=p_order for update;
  if not found or o.is_official or o.is_dropship or o.payment_livemode is distinct from false
    or o.stripe_session_id is distinct from p_session then return false; end if;
  select * into p from soldkicks_direct_qa.payments
    where order_id=p_order and stripe_account=p_stripe_account and stripe_session=p_session for update;
  if not found or p.stripe_intent is not null then return false; end if;
  if o.status='expired' then return true; end if;
  if o.status<>'pending' then return false; end if;
  perform set_config('soldkicks.direct_qa_order',p_order::text,true);
  update public.orders set status='expired' where id=p_order;
  perform set_config('soldkicks.direct_qa_order','',true);
  return true;
end $$;

create function public.soldkicks_direct_sandbox_refund_record(p_order uuid,p_stripe_account text,p_intent text,
 p_refund text,p_amount integer,p_status text) returns boolean language plpgsql security invoker set search_path='' as $$
declare o public.orders; p soldkicks_direct_qa.payments; existing soldkicks_direct_qa.refunds;
begin
  if p_refund is null or p_refund !~ '^re_[A-Za-z0-9_]{4,120}$' or p_amount is null or p_amount<=0
    or p_status is null or p_status not in ('succeeded','pending','failed','canceled') then return false; end if;
  select * into o from public.orders where id=p_order for update;
  if not found or o.is_official or o.is_dropship or o.payment_livemode is distinct from false
    or o.status not in ('paid','awaiting_shipment','shipped','delivered')
    or o.stripe_payment_intent_id is distinct from p_intent then return false; end if;
  select * into p from soldkicks_direct_qa.payments where order_id=p_order
    and stripe_account=p_stripe_account and stripe_intent=p_intent for update;
  if not found then return false; end if;
  select * into existing from soldkicks_direct_qa.refunds where order_id=p_order and stripe_refund=p_refund for update;
  if found then
    if existing.amount_cents<>p_amount then return false; end if;
    if existing.state<>'pending' then return existing.state=p_status; end if;
  end if;
  if p_status in ('pending','succeeded') and p_amount::bigint+
    coalesce((select sum(amount_cents) from soldkicks_direct_qa.refunds
      where order_id=p_order and stripe_refund<>p_refund and state in ('pending','succeeded')),0)>o.amount_cents
    then return false; end if;
  insert into soldkicks_direct_qa.refunds(order_id,stripe_refund,amount_cents,state)
    values(p_order,p_refund,p_amount,p_status) on conflict(order_id,stripe_refund) do update set state=excluded.state;
  return true;
end $$;
revoke all on all functions in schema soldkicks_direct_qa from public,anon,authenticated;
grant execute on function soldkicks_direct_qa.snapshot(public.orders,soldkicks_direct_qa.payments) to service_role;
revoke all on function public.soldkicks_direct_sandbox_reserve(uuid,uuid,text),
 public.soldkicks_direct_sandbox_lookup(text,text), public.soldkicks_direct_sandbox_bind(uuid,text,text),
 public.soldkicks_direct_sandbox_complete(uuid,text,text,text,jsonb),public.soldkicks_direct_sandbox_expire(uuid,text,text),
 public.soldkicks_direct_sandbox_refund_record(uuid,text,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.soldkicks_direct_sandbox_reserve(uuid,uuid,text),
 public.soldkicks_direct_sandbox_lookup(text,text), public.soldkicks_direct_sandbox_bind(uuid,text,text),
 public.soldkicks_direct_sandbox_complete(uuid,text,text,text,jsonb),public.soldkicks_direct_sandbox_expire(uuid,text,text),
 public.soldkicks_direct_sandbox_refund_record(uuid,text,text,text,integer,text) to service_role;
