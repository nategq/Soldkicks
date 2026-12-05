-- Preserve separate Buy Now and no-live-payment auction reservations.
create or replace function public.reserve_market_checkout(p_user uuid, p_listing uuid, p_room uuid,
  p_livemode boolean, p_official_enabled boolean)
returns public.orders language plpgsql security invoker set search_path = '' as $$
declare
  item public.sneaker_listings;
  stock public.official_inventory;
  purchase public.orders;
begin
  -- Fail closed before checking old pending sessions: these paths only know one unit.
  if exists(select 1 from public.sneaker_listings l where l.id=p_listing and l.listing_group_id is not null) then
    raise exception 'Choose a valid size and quantity for this checkout';
  end if;
  -- The existing live path locks the room before it locks the listing.
  if p_room is not null then
    purchase := public.reserve_checkout(p_user,p_listing,p_room);
  else
    select * into item from public.sneaker_listings where id = p_listing for update;
    if not coalesce(item.is_official,false) then
      purchase := public.reserve_checkout(p_user,p_listing,p_room);
    else
      if not p_official_enabled or item.seller_id = p_user then raise exception 'Official checkout is unavailable'; end if;
      select * into purchase from public.orders
        where listing_id = p_listing and buyer_id = p_user and is_official and official_preview_auction_id is null and status = 'pending';
      if found then
        if purchase.payment_livemode is distinct from p_livemode then raise exception 'Checkout payment mode changed'; end if;
        return purchase;
      end if;
      select * into stock from public.official_inventory where listing_id = p_listing for update;
      if not found or not stock.enabled or stock.available_units < 1 or item.status <> 'active' then
        raise exception 'This official drop is out of stock';
      end if;
      if stock.supplier_id is not null and not exists (
        select 1 from public.official_suppliers where id = stock.supplier_id and approved and active for share
      ) then raise exception 'This official drop is temporarily unavailable'; end if;

      insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
        checkout_expires_at,is_official,payment_livemode,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
      values (p_listing,p_user,item.seller_id,item.price_cents,0,'',clock_timestamp()+interval '55 minutes',
        true,p_livemode,concat_ws(' ',item.brand,item.model_name),item.us_size,item.size_system,item.photo_urls[1])
      returning * into purchase;
      insert into public.official_order_details(order_id,supplier_id,wholesale_cents,shipping_cents,fulfillment_cents)
      values (purchase.id,stock.supplier_id,stock.wholesale_cents,stock.shipping_cents,stock.fulfillment_cents);
      update public.official_inventory set available_units = available_units - 1 where listing_id = p_listing;
      if stock.available_units = 1 then
        update public.sneaker_listings set status = 'queued' where id = p_listing;
      end if;
      return purchase;
    end if;
  end if;

  if purchase.payment_livemode is not null and purchase.payment_livemode is distinct from p_livemode then
    raise exception 'Checkout payment mode changed';
  end if;
  -- Legacy sessions have their mode in their Stripe session ID.
  if purchase.payment_livemode is null and purchase.stripe_session_id is null then
    update public.orders set payment_livemode = p_livemode where id = purchase.id returning * into purchase;
  end if;
  return purchase;
end
$$;

create or replace function public.reserve_official_live_checkout(p_user uuid,p_listing uuid,p_quantity integer)
returns public.orders language plpgsql security invoker set search_path='' as $$
declare item public.sneaker_listings; stock public.official_inventory; purchase public.orders;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found or p_user is null or p_quantity is null or p_quantity not between 1 and 10000
    or item.listing_group_id is null or not item.is_official or item.is_dropship
    or item.listing_type<>'buy_now' or item.seller_id=p_user
    or not public.marketplace_listing_allows_new_trade(p_listing,p_user) then
    raise exception 'Official size checkout is unavailable';
  end if;
  -- A reserved order with a Stripe session only expires on provider evidence.
  -- Do not wait for an order row held by a concurrent provider callback.
  update public.orders set status='expired' where id in (
    select id from public.orders where listing_id=p_listing and is_official and unit_price_cents is not null
      and payment_livemode is true and status='pending' and stripe_session_id is null
      and checkout_expires_at<=clock_timestamp() for update skip locked
  );
  -- The expiry trigger can make a previously sold-out size active again.
  select * into item from public.sneaker_listings where id=p_listing;
  select * into purchase from public.orders
    where listing_id=p_listing and buyer_id=p_user and is_official and official_preview_auction_id is null and status='pending';
  if found then
    if purchase.quantity<>p_quantity or purchase.unit_price_cents is null or purchase.payment_livemode is not true then
      raise exception 'A checkout is already open for this size. Finish it or wait for it to expire.';
    end if;
    return purchase;
  end if;
  select * into stock from public.official_inventory where listing_id=p_listing for update;
  if not found or not stock.enabled or stock.supplier_id is not null or stock.available_units<p_quantity or item.status<>'active' then
    raise exception 'Not enough pairs are available in this size';
  end if;
  if item.price_cents::bigint*p_quantity>1000000 then raise exception 'This checkout exceeds the $10,000 order limit'; end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,
    checkout_expires_at,is_official,payment_livemode,sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo,
    quantity,unit_price_cents)
  values(p_listing,p_user,item.seller_id,item.price_cents*p_quantity,0,'',clock_timestamp()+interval '55 minutes',true,true,
    concat_ws(' ',item.brand,item.model_name),item.us_size,item.size_system,item.photo_urls[1],p_quantity,item.price_cents)
  returning * into purchase;
  insert into public.official_order_details(order_id,supplier_id,wholesale_cents,shipping_cents,fulfillment_cents)
    values(purchase.id,null,stock.wholesale_cents*p_quantity,stock.shipping_cents*p_quantity,stock.fulfillment_cents*p_quantity);
  update public.official_inventory set available_units=available_units-p_quantity where listing_id=p_listing;
  if stock.available_units=p_quantity then update public.sneaker_listings set status='queued' where id=p_listing; end if;
  return purchase;
end $$;

create or replace function public.guard_official_inventory_capacity() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.supplier_id is not null and exists(select 1 from public.sneaker_listings l
    where l.id=new.listing_id and l.listing_group_id is not null) then
    raise exception 'A grouped Official drop requires in-hand inventory';
  end if;
  if new.available_units + (select coalesce(sum(o.quantity),0) from public.orders o
    where o.listing_id=new.listing_id and o.is_official and o.official_preview_auction_id is null and o.status='pending') > 10000 then
    raise exception 'Available stock plus pending reservations cannot exceed 10000';
  end if;
  return new;
end $$;
