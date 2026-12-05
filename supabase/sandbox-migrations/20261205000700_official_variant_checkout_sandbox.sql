-- Isolated paid variant QA only. Apply to the disposable Sandbox, never the live project.
begin;
alter table public.orders add column official_variant_sandbox boolean not null default false;
alter table public.orders drop constraint order_variant_quantity_shape;
alter table public.orders add constraint order_variant_quantity_shape check (
  quantity between 1 and 10000 and (
    (unit_price_cents is not null and unit_price_cents between 500 and 1000000
      and is_official and amount_cents = unit_price_cents::bigint * quantity
      and amount_cents <= 1000000
      and ((payment_livemode is true and not official_variant_sandbox)
        or (payment_livemode is false and official_variant_sandbox and official_preview_auction_id is null
          and not is_dropship and fee_cents=0 and stripe_account_id='')))
    or (unit_price_cents is null and quantity=1 and not official_variant_sandbox)
  )
);

create function public.reserve_official_variant_sandbox_checkout(p_user uuid,p_listing uuid,p_quantity integer)
returns public.orders language plpgsql security invoker set search_path='' as $$
declare item public.sneaker_listings; stock public.official_inventory; purchase public.orders;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found or p_user is null or p_quantity is null or p_quantity not between 1 and 10000
    or item.model_name not like 'Sandbox QA %' or item.listing_group_id is null or not item.is_official or item.is_dropship
    or item.listing_type<>'buy_now' or item.seller_id=p_user
    or not public.marketplace_listing_allows_new_trade(p_listing,p_user) then
    raise exception 'Official size checkout is unavailable';
  end if;
  -- A reserved order with a Stripe session only expires on provider evidence.
  -- Do not wait for an order row held by a concurrent provider callback.
  update public.orders set status='expired' where id in (
    select id from public.orders where listing_id=p_listing and is_official and unit_price_cents is not null
      and payment_livemode is false and official_variant_sandbox and status='pending' and stripe_session_id is null
      and checkout_expires_at<=clock_timestamp() for update skip locked
  );
  -- The expiry trigger can make a previously sold-out size active again.
  select * into item from public.sneaker_listings where id=p_listing;
  select * into purchase from public.orders
    where listing_id=p_listing and buyer_id=p_user and is_official and official_preview_auction_id is null and status='pending';
  if found then
    if purchase.quantity<>p_quantity or purchase.unit_price_cents is null or purchase.payment_livemode is not false or not purchase.official_variant_sandbox then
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
    quantity,unit_price_cents,official_variant_sandbox)
  values(p_listing,p_user,item.seller_id,item.price_cents*p_quantity,0,'',clock_timestamp()+interval '55 minutes',true,false,
    concat_ws(' ',item.brand,item.model_name),item.us_size,item.size_system,item.photo_urls[1],p_quantity,item.price_cents,true)
  returning * into purchase;
  insert into public.official_order_details(order_id,supplier_id,wholesale_cents,shipping_cents,fulfillment_cents)
    values(purchase.id,null,stock.wholesale_cents*p_quantity,stock.shipping_cents*p_quantity,stock.fulfillment_cents*p_quantity);
  update public.official_inventory set available_units=available_units-p_quantity where listing_id=p_listing;
  if stock.available_units=p_quantity then update public.sneaker_listings set status='queued' where id=p_listing; end if;
  return purchase;
end $$;
revoke execute on function public.reserve_official_variant_sandbox_checkout(uuid,uuid,integer)
  from public,anon,authenticated;
grant execute on function public.reserve_official_variant_sandbox_checkout(uuid,uuid,integer)
  to service_role;
commit;
