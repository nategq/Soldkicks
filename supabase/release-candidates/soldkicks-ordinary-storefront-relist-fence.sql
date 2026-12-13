-- Isolated Sandbox candidate only; no changes to the existing timed trigger,
-- timers, public relist RPC, non-ordinary modes or bidder rules.
begin;
do $install$
begin
  if current_setting('soldkicks.ordinary_storefront_relist_install_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-relist-fence-v1'
  then raise exception 'Ordinary storefront Sandbox relist fence installation denied'; end if;
end;
$install$;
create function soldkicks_ordinary_auction_review.guard_ordinary_storefront_sandbox_relist()
returns trigger language plpgsql security definer set search_path='' as $fn$
declare
  parent public.sneaker_listings%rowtype;
begin
  if tg_table_schema<>'public' or tg_table_name<>'sneaker_listings' or tg_op<>'INSERT'
    then raise exception 'Unexpected ordinary storefront relist guard target' using errcode='55000'; end if;
  if new.storefront_relisted_from is null then return new; end if;

  -- Start every successor check under the original listing lock. Ordinary
  -- lane selection, canonical bid/award preparation, settlement, and relist
  -- all serialize on this same row; never lock a private scope first.
  select * into parent from public.sneaker_listings where id=new.storefront_relisted_from for update;
  if not found then return new; end if;
  if not exists(select 1 from soldkicks_ordinary_auction_review.storefront_lane_owners o
    where o.listing_id=parent.id and o.lane='ordinary_storefront_sandbox') then return new; end if;

  -- The high bidder is canonical even before the private claim is committed.
  -- No automatic timeout is proof that a submitted external confirmation did
  -- not capture. Failed/held asynchronous outcomes require explicit review.
  if parent.high_bidder_id is not null or parent.high_bid_cents is not null
    or exists(select 1 from soldkicks_ordinary_auction_review.claims a
      where a.lane='ordinary_storefront' and a.scope_id=parent.id)
    or exists(select 1 from soldkicks_ordinary_auction_review.storefront_order_outbox o where o.listing_id=parent.id)
    then raise exception 'Resolve the original storefront winner payment before relisting' using errcode='55000';
  end if;
  return new;
end;
$fn$;
revoke all on function soldkicks_ordinary_auction_review.guard_ordinary_storefront_sandbox_relist()
  from public,anon,authenticated,service_role;
create trigger guard_ordinary_storefront_sandbox_relist before insert on public.sneaker_listings
  for each row when(new.storefront_relisted_from is not null)
  execute function soldkicks_ordinary_auction_review.guard_ordinary_storefront_sandbox_relist();
commit;
