begin;
set local lock_timeout='5s';

-- The original duration and scheduled start remain on the row for audit.
-- Early end records the seller-selected cutoff and changes only effective ends_at.
alter table public.sneaker_listings
  add column storefront_early_ended_at timestamptz,
  add column storefront_bid_messages_enabled boolean not null default false,
  drop constraint storefront_timed_bid_shape,
  add constraint storefront_timed_bid_shape check (
    (storefront_starts_at is null and storefront_duration_seconds is null
      and storefront_relisted_from is null and storefront_early_ended_at is null
      and not storefront_bid_messages_enabled)
    or (
      storefront_starts_at is not null and pg_catalog.isfinite(storefront_starts_at)
      and storefront_duration_seconds is not null and storefront_duration_seconds between 30 and 604800
      and ends_at is not null
      and (
        (storefront_early_ended_at is null
          and ends_at=storefront_starts_at+storefront_duration_seconds*interval '1 second')
        or (
          storefront_early_ended_at is not null
          and ends_at=storefront_early_ended_at and storefront_early_ended_at>=storefront_starts_at
          and storefront_early_ended_at<storefront_starts_at+storefront_duration_seconds*interval '1 second'
        )
      )
      and listing_type='timed_auction' and status='active'
      and not is_official and not is_dropship and stream_id is null
      and not live_auto_payment and live_round_started_at is null and buy_now_cents is null
      and (high_bidder_id is null)=(high_bid_cents is null)
      and (high_bid_cents is null or high_bid_cents between price_cents and 1000000)
      and (storefront_relisted_from is null or storefront_relisted_from<>id)
    )
  );

create or replace function public.guard_storefront_timed_bid() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  mutation text:=coalesce(current_setting('soldkicks.storefront_bid_mutation',true),'');
begin
  if tg_op='INSERT' then
    if new.storefront_starts_at is not null and current_user in ('anon','authenticated') then
      raise exception 'Use the seller studio to publish a timed storefront bid';
    end if;
    if new.storefront_early_ended_at is not null or new.storefront_bid_messages_enabled then
      raise exception 'Publish first, then use storefront bid settings';
    end if;
    return new;
  end if;
  if old.storefront_starts_at is null then
    if tg_op='DELETE' then return old; end if;
    if new.storefront_starts_at is not null then
      raise exception 'Publish a new listing to create a timed storefront bid';
    end if;
    return new;
  end if;
  if tg_op='DELETE' or current_user in ('anon','authenticated') then
    raise exception 'A published storefront bid is locked. Relist it after it closes.';
  end if;

  -- These authorization scopes are set transaction-locally only by the
  -- service RPCs below, after ownership is checked under the listing lock.
  if mutation='end:'||old.id::text then
    if old.storefront_early_ended_at is not null
      or new.storefront_early_ended_at is null
      or new.storefront_early_ended_at<old.storefront_starts_at
      or new.storefront_early_ended_at>=old.ends_at
      or new.storefront_early_ended_at>clock_timestamp()
      or new.ends_at is distinct from new.storefront_early_ended_at
      or (to_jsonb(new) - 'ends_at' - 'storefront_early_ended_at')
        is distinct from (to_jsonb(old) - 'ends_at' - 'storefront_early_ended_at') then
      raise exception 'Invalid early close for this storefront bid';
    end if;
    return new;
  end if;
  if mutation='messages:'||old.id::text then
    if (to_jsonb(new) - 'storefront_bid_messages_enabled')
      is distinct from (to_jsonb(old) - 'storefront_bid_messages_enabled') then
      raise exception 'Invalid message settings update for this storefront bid';
    end if;
    return new;
  end if;
  if (to_jsonb(new) - 'high_bidder_id' - 'high_bid_cents')
    is distinct from (to_jsonb(old) - 'high_bidder_id' - 'high_bid_cents') then
    raise exception 'A published storefront bid is locked. Relist it after it closes.';
  end if;
  return new;
end $$;

create function public.end_storefront_bid_now(p_seller uuid,p_listing uuid)
returns table(listing_id uuid,ends_at timestamptz,had_bids boolean,already_closed boolean,
  winning_bid_cents integer,settlement_ready boolean)
language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  moment timestamptz;
  closed_before_call boolean;
begin
  -- The bid, relist, and settlement functions lock this same row. A completed
  -- bid before this lock is part of the result; later bids see the new cutoff.
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or item.seller_id is distinct from p_seller or item.storefront_starts_at is null
    or item.listing_type<>'timed_auction' or item.status<>'active'
    or not exists(select 1 from public.marketplace_profiles where id=p_seller and seller_verified) then
    raise exception 'This storefront bid is unavailable';
  end if;
  moment:=clock_timestamp();
  if item.storefront_starts_at>moment then
    raise exception 'A scheduled storefront bid cannot end before it starts';
  end if;
  closed_before_call:=item.ends_at<=moment;
  if not closed_before_call then
    perform set_config('soldkicks.storefront_bid_mutation','end:'||item.id::text,true);
    update public.sneaker_listings set ends_at=moment,storefront_early_ended_at=moment where id=item.id
      returning * into item;
    perform set_config('soldkicks.storefront_bid_mutation','',true);
  end if;

  return query select item.id,item.ends_at,item.high_bidder_id is not null,closed_before_call,item.high_bid_cents,
    exists(
      select 1 from public.bids b join public.storefront_preview_bid_consents c on c.bid_id=b.id
      where b.listing_id=item.id and b.bidder_id=item.high_bidder_id and b.amount_cents=item.high_bid_cents
    );
end $$;

create function public.set_storefront_bid_messages(p_seller uuid,p_listing uuid,p_enabled boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
declare item public.sneaker_listings;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or item.seller_id is distinct from p_seller or item.storefront_starts_at is null
    or item.listing_type<>'timed_auction' or item.status<>'active' or p_enabled is null
    or not exists(select 1 from public.marketplace_profiles where id=p_seller and seller_verified) then
    raise exception 'This storefront bid is unavailable';
  end if;
  if p_enabled and item.ends_at<=clock_timestamp() then
    raise exception 'A closed storefront bid cannot accept new messages';
  end if;
  if item.storefront_bid_messages_enabled is distinct from p_enabled then
    perform set_config('soldkicks.storefront_bid_mutation','messages:'||item.id::text,true);
    update public.sneaker_listings set storefront_bid_messages_enabled=p_enabled where id=item.id;
    perform set_config('soldkicks.storefront_bid_mutation','',true);
  end if;
  return p_enabled;
end $$;

revoke all on function public.end_storefront_bid_now(uuid,uuid),public.set_storefront_bid_messages(uuid,uuid,boolean)
  from public,anon,authenticated;
grant execute on function public.end_storefront_bid_now(uuid,uuid),public.set_storefront_bid_messages(uuid,uuid,boolean)
  to service_role;
commit;
