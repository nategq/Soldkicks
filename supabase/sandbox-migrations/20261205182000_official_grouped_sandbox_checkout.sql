-- Isolated SoldKicks Sandbox only (uorfkmptxsgwdkezacyc).
-- Depends on #93's existing quantity, unit-price, and restore-stock support.
-- No live checkout, Stripe calls, auth/storage changes, or fixtures.
begin;
set local statement_timeout='30s';
set local lock_timeout='5s';
do $preflight$ begin
  if to_regprocedure('public.reserve_official_variant_sandbox_checkout(uuid,uuid,integer)') is null
     or to_regclass('public.official_preview_auctions') is null then
    raise exception 'Expected the existing isolated SoldKicks variant Sandbox';
  end if;
end $preflight$;

alter table public.orders add column official_grouped_sandbox boolean not null default false,
  add constraint order_official_grouped_sandbox_shape check (
    not official_grouped_sandbox or (
      official_variant_sandbox and is_official and payment_livemode is false
      and official_preview_auction_id is null and not is_dropship
      and quantity between 1 and 10000 and unit_price_cents between 500 and 1000000
      and amount_cents=unit_price_cents::bigint*quantity and amount_cents<=1000000
      and fee_cents=0 and stripe_account_id=''
      and (stripe_session_id is null or stripe_session_id ~ '^cs_test_[A-Za-z0-9]+$')
      and (stripe_payment_intent_id is null or stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]+$')
      and (status not in ('paid','awaiting_shipment','shipped','delivered')
           or (stripe_session_id is not null and stripe_payment_intent_id is not null))
    )
  );

create function public.guard_official_grouped_sandbox_order() returns trigger
language plpgsql security invoker set search_path='' as $guard$
begin
  if tg_op='UPDATE' then
    if old.official_grouped_sandbox is distinct from new.official_grouped_sandbox
       or (old.official_grouped_sandbox and
          (new.official_variant_sandbox is distinct from old.official_variant_sandbox
           or (old.stripe_session_id is not null and old.stripe_session_id is distinct from new.stripe_session_id)
           or (old.stripe_payment_intent_id is not null and old.stripe_payment_intent_id is distinct from new.stripe_payment_intent_id))) then
      raise exception 'Grouped Sandbox payment binding cannot change';
    end if;
  elsif new.official_grouped_sandbox then
    if not exists (select 1 from public.sneaker_listings l where l.id=new.listing_id
       and l.listing_group_id is not null and l.is_official and not l.is_dropship
       and l.listing_type='buy_now' and l.model_name like 'Sandbox Grouped QA %') then
      raise exception 'Order must target an isolated grouped fixture';
    end if;
  end if;
  return new;
end
$guard$;
revoke execute on function public.guard_official_grouped_sandbox_order() from public,anon,authenticated;
create trigger guard_official_grouped_sandbox_order before insert or update on public.orders
for each row execute function public.guard_official_grouped_sandbox_order();

create function public.reserve_official_grouped_sandbox_checkout(p_user uuid,p_listing uuid,p_quantity integer)
returns public.orders language plpgsql security invoker set search_path='' as $reserve$
declare item public.sneaker_listings; stock public.official_inventory; purchase public.orders;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found or p_user is null or p_quantity is null or p_quantity not between 1 and 10000
    or item.model_name not like 'Sandbox Grouped QA %' or item.listing_group_id is null
    or not item.is_official or item.is_dropship or item.listing_type<>'buy_now'
    or item.seller_id=p_user or not coalesce(public.marketplace_listing_allows_new_trade(p_listing,p_user),false) then
    raise exception 'Grouped Sandbox checkout is unavailable';
  end if;

  -- Existing quantity-based restore trigger handles exactly one pending -> expired transition.
  -- Only sweep an old hold that was never exposed to the buyer by session binding.
  update public.orders o set status='expired' where o.id in (
    select expired.id from public.orders expired where expired.listing_id=p_listing
      and expired.official_grouped_sandbox and expired.status='pending' and expired.stripe_session_id is null
      and expired.checkout_expires_at<=clock_timestamp() for update skip locked
  );

  select * into item from public.sneaker_listings where id=p_listing;
  select * into purchase from public.orders
    where listing_id=p_listing and buyer_id=p_user and is_official and status='pending';
  if found then
    if not purchase.official_grouped_sandbox or purchase.quantity<>p_quantity
       or (purchase.stripe_session_id is null and purchase.checkout_expires_at<=clock_timestamp()) then
      raise exception 'A checkout is already open for this size. Finish it or wait for it to expire.';
    end if;
    return purchase;
  end if;

  select * into stock from public.official_inventory where listing_id=p_listing for update;
  if not found or not stock.enabled or stock.supplier_id is not null or stock.available_units<p_quantity
      or item.status<>'active' then
    raise exception 'Not enough pairs are available in this size';
  end if;
  if item.price_cents not between 500 and 1000000 or item.price_cents::bigint*p_quantity>1000000
    or greatest(stock.wholesale_cents,stock.shipping_cents,stock.fulfillment_cents)::bigint*p_quantity>2147483647 then
    raise exception 'This checkout exceeds the grouped Sandbox order limit';
  end if;

  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
    checkout_expires_at,is_official,payment_livemode,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo,
    quantity,unit_price_cents,official_variant_sandbox,official_grouped_sandbox)
  values(p_listing,p_user,item.seller_id,item.price_cents*p_quantity,0,'',clock_timestamp()+interval '55 minutes',true,false,
    concat_ws(' ',item.brand,item.model_name),item.us_size,item.size_system,item.photo_urls[1],
    p_quantity,item.price_cents,true,true)
  returning * into purchase;
  insert into public.official_order_details(order_id,supplier_id,wholesale_cents,shipping_cents,fulfillment_cents)
    values(purchase.id,null,stock.wholesale_cents*p_quantity,stock.shipping_cents*p_quantity,stock.fulfillment_cents*p_quantity);
  update public.official_inventory set available_units=available_units-p_quantity where listing_id=p_listing;
  if stock.available_units=p_quantity then update public.sneaker_listings set status='queued' where id=p_listing; end if;
  return purchase;
end
$reserve$;

create function public.complete_official_grouped_sandbox_checkout(
  p_order uuid,p_session text,p_intent text,p_quantity integer,p_unit_price_cents integer,p_amount integer,
  p_shipping jsonb default null)
returns boolean language plpgsql security invoker set search_path='' as $complete$
declare purchase public.orders;
begin
  if p_session is null or p_session !~ '^cs_test_[A-Za-z0-9]+$'
    or p_intent is null or p_intent !~ '^pi_[A-Za-z0-9]+$'
    or (p_shipping is not null and jsonb_typeof(p_shipping) <> 'object') then
    raise exception 'Invalid grouped Sandbox payment evidence';
  end if;

  select * into purchase from public.orders where id=p_order for update;
  if not found or not purchase.official_grouped_sandbox or purchase.payment_livemode is not false
    or not purchase.official_variant_sandbox or not purchase.is_official
    or purchase.stripe_session_id is distinct from p_session or purchase.quantity is distinct from p_quantity
    or purchase.unit_price_cents is distinct from p_unit_price_cents or purchase.amount_cents is distinct from p_amount then
    raise exception 'Grouped Sandbox payment does not match its exact bound order';
  end if;
  if purchase.status in ('paid','awaiting_shipment','shipped','delivered') then
    if purchase.stripe_payment_intent_id is distinct from p_intent or not exists (
      select 1 from public.official_order_details d where d.order_id=purchase.id and d.payment_intent_id=p_intent
    ) then raise exception 'Grouped Sandbox payment does not match its recorded intent'; end if;
    return false;
  end if;
  if purchase.status<>'pending' or (purchase.stripe_payment_intent_id is not null
      and purchase.stripe_payment_intent_id is distinct from p_intent) then
    raise exception 'Grouped Sandbox order is no longer pending';
  end if;

  -- Unique intent already enforced on both existing tables; never reopen stock or issue another payment.
  update public.official_order_details set payment_intent_id=p_intent
    where order_id=purchase.id and (payment_intent_id is null or payment_intent_id=p_intent);
  if not found then raise exception 'Grouped Sandbox payment intent mismatch'; end if;
  update public.orders set status='awaiting_shipment',stripe_payment_intent_id=p_intent,shipping=p_shipping
    where id=purchase.id;
  return true;
end
$complete$;

create function public.expire_official_grouped_sandbox_checkout(
  p_order uuid,p_session text,p_quantity integer,p_unit_price_cents integer,p_amount integer)
returns boolean language plpgsql security invoker set search_path='' as $expire$
declare child uuid; purchase public.orders;
begin
  if p_session is null or p_session !~ '^cs_test_[A-Za-z0-9]+$' then
    raise exception 'Invalid grouped Sandbox payment evidence';
  end if;

  -- Match reserve lock order (listing, then order), so stock restore remains safe when races occur.
  select listing_id into child from public.orders where id=p_order and official_grouped_sandbox;
  if not found or child is null then raise exception 'Grouped Sandbox order is unavailable'; end if;
  perform 1 from public.sneaker_listings where id=child for update;
  if not found then raise exception 'Grouped Sandbox listing is unavailable'; end if;
  select * into purchase from public.orders where id=p_order for update;
  if not found or purchase.listing_id is distinct from child or not purchase.official_grouped_sandbox
    or not purchase.is_official or purchase.payment_livemode is not false or not purchase.official_variant_sandbox
    or purchase.stripe_session_id is distinct from p_session or purchase.quantity is distinct from p_quantity
    or purchase.unit_price_cents is distinct from p_unit_price_cents or purchase.amount_cents is distinct from p_amount
    or purchase.stripe_payment_intent_id is not null then
    raise exception 'Grouped Sandbox expiration does not match its exact bound order';
  end if;
  if purchase.status='expired' then return false; end if;
  if purchase.status<>'pending' then raise exception 'Grouped Sandbox order is no longer pending'; end if;
  update public.orders set status='expired' where id=purchase.id;
  return true;
end
$expire$;

revoke execute on function public.reserve_official_grouped_sandbox_checkout(uuid,uuid,integer),
 public.complete_official_grouped_sandbox_checkout(uuid,text,text,integer,integer,integer,jsonb),
 public.expire_official_grouped_sandbox_checkout(uuid,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.reserve_official_grouped_sandbox_checkout(uuid,uuid,integer),
 public.complete_official_grouped_sandbox_checkout(uuid,text,text,integer,integer,integer,jsonb),
 public.expire_official_grouped_sandbox_checkout(uuid,text,integer,integer,integer) to service_role;
commit;
