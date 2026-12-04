begin;

-- The queue is a live projection of paid orders, not a duplicate copy of
-- buyer data. Shipping fields are returned only for an eligible single export.
create function public.supplier_hub_orders(p_actor uuid,p_official boolean,p_order uuid default null)
returns table(id uuid,title text,status text,created_at timestamptz,supplier_name text,
  supplier_sku text,supplier_order_id text,shipping jsonb,shipping_name text,can_export boolean)
language sql stable security invoker set search_path='' as $$
  select o.id,coalesce(nullif(o.sneaker_title,''),nullif(concat_ws(' ', l.brand,l.model_name),''),'Dropship order'),
    o.status,o.created_at,s.supplier_name,s.supplier_sku,s.supplier_order_id,
    case when p_order is not null then o.shipping end,
    case when p_order is not null then coalesce(nullif(o.shipping->>'name',''),o.checkout_buyer_name) end, eligible.can_export
  from public.orders o
  join soldkicks_fulfillment_private.order_suppliers s on s.order_id=o.id
  left join public.sneaker_listings l on l.id=o.listing_id
  cross join lateral (
    select (o.status in ('paid','awaiting_shipment')
      and nullif(o.shipping->'address'->>'line1','') is not null and nullif(o.shipping->'address'->>'country','') is not null
      and not exists(select 1 from public.refund_cases r where r.order_id=o.id and r.status<>'Declined')
      and (not o.is_official or exists(select 1 from public.official_order_details d
        where d.order_id=o.id and d.refunded_cents<o.amount_cents))) as can_export
  ) eligible
  where p_actor is not null and o.is_official=p_official and (p_official or o.seller_id=p_actor)
    and o.is_dropship and o.payment_livemode is true
    and (left(o.stripe_session_id,8)='cs_live_' or left(o.stripe_payment_intent_id,3)='pi_')
    and o.status in ('paid','awaiting_shipment','shipped','delivered')
    and (p_order is null or (o.id=p_order and eligible.can_export))
  order by o.created_at desc, o.id desc limit 100
$$;

-- Stripe, buyer addresses and secrets are never available to the callback.
-- Lock and re-check the order before accepting proof of shipment.
create function public.supplier_hub_accept_tracking(p_actor uuid,p_official boolean,p_order uuid,
  p_supplier_order text,p_carrier text,p_tracking text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare purchase public.orders;
begin
  if p_actor is null then return false; end if;
  select * into purchase from public.orders o where o.id=p_order and o.is_dropship
    and o.is_official=p_official and (p_official or o.seller_id=p_actor)
    and o.payment_livemode is true
    and (left(o.stripe_session_id,8)='cs_live_' or left(o.stripe_payment_intent_id,3)='pi_')
    for update;
  if not found then return false; end if;
  if purchase.status in ('shipped','delivered') then
    return purchase.shipping_carrier=p_carrier and purchase.tracking_number=p_tracking and exists(
      select 1 from soldkicks_fulfillment_private.order_suppliers s
      where s.order_id=p_order and s.supplier_order_id=trim(p_supplier_order));
  end if;
  if not exists(select 1 from public.supplier_hub_orders(p_actor,p_official,p_order)) then return false; end if;
  return public.soldkicks_fulfill_dropship(p_order,p_actor,p_official,p_supplier_order,p_carrier,p_tracking);
end
$$;

revoke all on function public.supplier_hub_orders(uuid,boolean,uuid),
  public.supplier_hub_accept_tracking(uuid,boolean,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.supplier_hub_orders(uuid,boolean,uuid),
  public.supplier_hub_accept_tracking(uuid,boolean,uuid,text,text,text) to service_role;
commit;
