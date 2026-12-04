begin;

-- The live Official entry point cannot fall through into marketplace checkout,
-- even if a buyer guesses a listing ID or an admin changes that listing concurrently.
create function public.reserve_official_live_checkout(p_user uuid,p_listing uuid)
returns public.orders language plpgsql set search_path='' as $$
declare item public.sneaker_listings; purchase public.orders;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found or not item.is_official or item.listing_type<>'buy_now' or item.seller_id=p_user then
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

revoke all on function public.reserve_official_live_checkout(uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_official_live_checkout(uuid,uuid) to service_role;
commit;
