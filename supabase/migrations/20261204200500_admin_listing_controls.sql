begin;
set local lock_timeout='5s';

do $$
declare previous text;
begin
  select pg_catalog.pg_get_expr(c.conbin,c.conrelid) into previous
    from pg_catalog.pg_constraint c
    where c.conrelid='public.marketplace_moderation_actions'::regclass
      and c.conname='marketplace_moderation_actions_action_check';
  if previous is null then raise exception 'Moderation action constraint not found'; end if;
  alter table public.marketplace_moderation_actions drop constraint marketplace_moderation_actions_action_check;
  execute format(
    'alter table public.marketplace_moderation_actions add constraint marketplace_moderation_actions_action_check check ((%s) or action in (%L,%L))',
    previous,'admin_end_bid','admin_edit_listing'
  );
end $$;

-- The scope is checked again while holding the listing lock on save.
-- Reservations/bidding use the same lock; even expired order/bid records freeze
-- the item for this editor so order snapshots and bidder expectations survive.
create function public.admin_listing_edit_scope(item public.sneaker_listings,p_now timestamptz)
returns text language sql stable security invoker set search_path='' as $$
  select case
    when item.moderated_at is not null or item.live_moderated_at is not null
      or item.status='sold' or item.high_bidder_id is not null or item.high_bid_cents is not null
      or exists(select 1 from public.orders where listing_id=item.id)
      or exists(select 1 from public.bids where listing_id=item.id)
      or exists(select 1 from public.live_bid_holds where listing_id=item.id)
      then null
    when item.listing_type='buy_now' and item.status='active' and item.stream_id is null then 'fixed'
    when item.listing_type='timed_auction' and item.status='active' and item.ends_at>p_now then 'description'
    when item.listing_type='live_auction' and item.status='queued' and item.stream_id is null then 'description'
    else null
  end
$$;

create function public.admin_listing_control_revision(item public.sneaker_listings)
returns text language sql stable security invoker set search_path='' as $$
  select md5(jsonb_build_array(item.brand,item.model_name,item.description,item.price_cents,
    item.status,item.listing_type,item.ends_at,item.moderated_at)::text)
$$;

create function public.admin_listing_can_end(item public.sneaker_listings,p_now timestamptz)
returns boolean language sql stable security invoker set search_path='' as $$
  select item.status='active' and item.moderated_at is null and item.live_moderated_at is null
    and coalesce(item.storefront_starts_at<=p_now,true)
    and (
      (item.listing_type='timed_auction' and item.ends_at>p_now)
      or (item.listing_type='live_auction' and item.stream_id is not null and (item.ends_at is null or item.ends_at>p_now))
    )
$$;

create function public.admin_listing_control_state(p_actor uuid,p_admin_email text,p_listing uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare item public.sneaker_listings; stamp timestamptz:=clock_timestamp();
begin
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
  select * into item from public.sneaker_listings where id=p_listing;
  if not found then raise exception 'Listing not found'; end if;
  return jsonb_build_object(
    'listingId',item.id,'brand',item.brand,'modelName',item.model_name,'description',item.description,
    'priceCents',item.price_cents,'editScope',public.admin_listing_edit_scope(item,stamp),
    'canEnd',public.admin_listing_can_end(item,stamp),'revision',public.admin_listing_control_revision(item)
  );
end $$;

create function public.admin_edit_listing(p_actor uuid,p_admin_email text,p_listing uuid,
  p_reason text,p_revision text,p_brand text,p_model_name text,p_price_cents integer,p_description text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  scope text;
  reason text:=btrim(p_reason);
  edited_description text:=nullif(btrim(p_description),'');
  changed_fields jsonb;
begin
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
  if reason is null or char_length(reason) not between 3 and 240 or reason ~ '[[:cntrl:]]' then
    raise exception 'Enter a reason between 3 and 240 characters';
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found then raise exception 'Listing not found'; end if;
  scope:=public.admin_listing_edit_scope(item,clock_timestamp());
  if scope is null then raise exception 'This listing is locked by its current status, bids, or order history'; end if;
  if p_revision is distinct from public.admin_listing_control_revision(item) then
    raise exception 'This listing changed. Close and reopen Edit before saving';
  end if;
  if char_length(edited_description)>2000 then raise exception 'Description is too long'; end if;
  if scope='description' and (p_brand is not null or p_model_name is not null or p_price_cents is not null) then
    raise exception 'Only the auction description can be corrected before the first bid';
  end if;
  if scope='fixed' and (
    p_brand is null or char_length(btrim(p_brand)) not between 1 and 64 or p_brand ~ '[[:cntrl:]]'
    or p_model_name is null or char_length(btrim(p_model_name)) not between 1 and 100 or p_model_name ~ '[[:cntrl:]]'
    or p_price_cents is null or p_price_cents not between 500 and 1000000
  ) then raise exception 'Check the title and price'; end if;

  select coalesce(jsonb_agg(name),'[]'::jsonb) into changed_fields
  from (values
    ('description',edited_description is distinct from item.description),
    ('brand',scope='fixed' and btrim(p_brand) is distinct from item.brand),
    ('modelName',scope='fixed' and btrim(p_model_name) is distinct from item.model_name),
    ('priceCents',scope='fixed' and p_price_cents is distinct from item.price_cents)
  ) fields(name,changed) where changed;
  if jsonb_array_length(changed_fields)=0 then raise exception 'No listing changes to save'; end if;

  if scope='fixed' then
    update public.sneaker_listings
      set brand=btrim(p_brand),model_name=btrim(p_model_name),price_cents=p_price_cents,description=edited_description
      where id=item.id;
  else
    perform set_config('soldkicks.storefront_bid_mutation','admin-copy:'||item.id::text,true);
    update public.sneaker_listings set description=edited_description where id=item.id;
    perform set_config('soldkicks.storefront_bid_mutation','',true);
  end if;

  insert into public.marketplace_moderation_actions(actor_id,action,room_id,target_user_id,listing_id,reason,detail)
  values(p_actor,'admin_edit_listing',item.stream_id,item.seller_id,item.id,reason,
    jsonb_build_object('fields',changed_fields,'scope',scope)
    ||case when scope='fixed' and item.price_cents<>p_price_cents
      then jsonb_build_object('oldPriceCents',item.price_cents,'newPriceCents',p_price_cents) else '{}'::jsonb end);
  return jsonb_build_object('listingId',item.id,'saved',true);
end $$;

-- Intentional moderation closure, not a policy takedown and not seller
-- award/settlement. Use the established visibility and hold-release marker;
-- do not start Stripe, change accepted bids, or touch existing order rows.
create function public.admin_end_listing_bid(p_actor uuid,p_admin_email text,p_listing uuid,p_reason text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  starting_room uuid;
  detached boolean:=false;
  stamp timestamptz;
  reason text:=btrim(p_reason);
begin
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
  if reason is null or char_length(reason) not between 3 and 240 or reason ~ '[[:cntrl:]]' then
    raise exception 'Enter a reason between 3 and 240 characters';
  end if;
  select stream_id into starting_room from public.sneaker_listings where id=p_listing;
  if not found then raise exception 'Listing not found'; end if;
  if starting_room is not null then
    perform 1 from public.live_streams where id=starting_room for update;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if not found then raise exception 'Listing not found'; end if;
  if item.stream_id is distinct from starting_room then
    raise exception 'The live listing changed. Refresh before trying again';
  end if;
  if item.moderated_at is not null then
    return jsonb_build_object('listingId',item.id,'alreadyClosed',true);
  end if;
  stamp:=clock_timestamp();
  if public.admin_listing_can_end(item,stamp) is distinct from true then
    raise exception 'Only an open bid can be ended here';
  end if;
  if starting_room is not null then
    update public.live_streams set pinned_listing_id=null,auction_promo=''
      where id=starting_room and pinned_listing_id=item.id;
    detached:=found;
  end if;
  perform set_config('soldkicks.listing_takedown','hide:'||item.id::text,true);
  update public.sneaker_listings set moderated_at=stamp,
    live_moderated_at=case when item.listing_type='live_auction' then coalesce(item.live_moderated_at,stamp)
      else item.live_moderated_at end
    where id=item.id;
  perform set_config('soldkicks.listing_takedown','',true);

  insert into public.marketplace_moderation_actions(actor_id,action,room_id,target_user_id,listing_id,reason,detail)
    values(p_actor,'admin_end_bid',starting_room,item.seller_id,item.id,reason,
      jsonb_build_object('detachedLivePin',detached,'listingType',item.listing_type,'awardStarted',false));
  return jsonb_build_object('listingId',item.id,'alreadyClosed',false);
end $$;

revoke all on function public.admin_listing_edit_scope(public.sneaker_listings,timestamptz),
  public.admin_listing_control_revision(public.sneaker_listings),
  public.admin_listing_can_end(public.sneaker_listings,timestamptz),
  public.admin_listing_control_state(uuid,text,uuid),
  public.admin_edit_listing(uuid,text,uuid,text,text,text,text,integer,text),
  public.admin_end_listing_bid(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.admin_listing_edit_scope(public.sneaker_listings,timestamptz),
  public.admin_listing_control_revision(public.sneaker_listings),
  public.admin_listing_can_end(public.sneaker_listings,timestamptz),
  public.admin_listing_control_state(uuid,text,uuid),
  public.admin_edit_listing(uuid,text,uuid,text,text,text,text,integer,text),
  public.admin_end_listing_bid(uuid,text,uuid,text) to service_role;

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

  if current_setting('soldkicks.listing_takedown',true)='hide:'||old.id::text then
    if old.moderated_at is not null or new.moderated_at is null
      or (to_jsonb(new)-'moderated_at') is distinct from (to_jsonb(old)-'moderated_at') then
      raise exception 'Invalid storefront listing takedown';
    end if;
    return new;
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
  if mutation='admin-copy:'||old.id::text then
    if (to_jsonb(new) - 'description') is distinct from (to_jsonb(old) - 'description') then
      raise exception 'Invalid admin bid description update';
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

commit;
