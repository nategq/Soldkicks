begin;
set local lock_timeout='5s';

-- Existing *_at with a NULL end remains a permanent legacy restriction.
alter table public.marketplace_account_moderation
  add column account_banned_until timestamptz,
  add column live_suspended_until timestamptz,
  add column trade_restricted_at timestamptz,
  add column trade_restricted_until timestamptz,
  add constraint marketplace_restriction_periods check (
    (account_banned_until is null or (account_banned_at is not null and account_banned_until>account_banned_at))
    and (live_suspended_until is null or (live_suspended_at is not null and live_suspended_until>live_suspended_at))
    and (trade_restricted_until is null or (trade_restricted_at is not null and trade_restricted_until>trade_restricted_at))
  );

alter table public.marketplace_moderation_actions
  drop constraint marketplace_moderation_actions_action_check,
  add constraint marketplace_moderation_actions_action_check check (
    action in ('force_end','stream_end_confirmed','delete_chat','mute_chat','unmute_chat','suspend_live','restore_live',
      'ban_account','unban_account','hide_listing','restore_listing','set_timed_restriction','lift_timed_restriction')
  );

create function public.marketplace_restriction_active(p_started timestamptz,p_expires timestamptz)
returns boolean language sql stable set search_path='' as $$
  select p_started is not null and (p_expires is null or p_expires>statement_timestamp())
$$;

create or replace function public.marketplace_account_is_banned(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.marketplace_account_moderation a where a.user_id=p_user
    and public.marketplace_restriction_active(a.account_banned_at,a.account_banned_until))
$$;

create function public.marketplace_user_live_restricted(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.marketplace_account_moderation a where a.user_id=p_user
    and public.marketplace_restriction_active(a.live_suspended_at,a.live_suspended_until))
$$;

create function public.marketplace_user_trade_restricted(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.marketplace_account_moderation a where a.user_id=p_user
    and public.marketplace_restriction_active(a.trade_restricted_at,a.trade_restricted_until))
$$;

create function public.marketplace_restriction_json(p_started timestamptz,p_expires timestamptz)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('active',public.marketplace_restriction_active(p_started,p_expires),
    'startedAt',p_started,'expiresAt',p_expires,'permanent',p_started is not null and p_expires is null)
$$;

create function public.marketplace_restriction_state(p_user uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'live',public.marketplace_restriction_json(a.live_suspended_at,a.live_suspended_until),
    'trade',public.marketplace_restriction_json(a.trade_restricted_at,a.trade_restricted_until),
    'account',public.marketplace_restriction_json(a.account_banned_at,a.account_banned_until)
  )
  from (select p_user as id) p left join public.marketplace_account_moderation a on a.user_id=p.id
$$;

create function public.my_marketplace_restrictions()
returns jsonb language sql stable security definer set search_path='' as $$
  select public.marketplace_restriction_state((select auth.uid()))
$$;

-- The old signature is used by existing RLS. Its two flags are now effective
-- values rather than tests for the presence of a historical timestamp.
create or replace function public.my_marketplace_moderation()
returns table(account_banned boolean,live_suspended boolean)
language sql stable security definer set search_path='' as $$
  select public.marketplace_account_is_banned((select auth.uid())),
    public.marketplace_user_live_restricted((select auth.uid()))
$$;

revoke all on function public.marketplace_restriction_active(timestamptz,timestamptz),
  public.marketplace_restriction_json(timestamptz,timestamptz),
  public.marketplace_user_live_restricted(uuid),public.marketplace_user_trade_restricted(uuid),
  public.marketplace_restriction_state(uuid),public.my_marketplace_restrictions()
  from public,anon,authenticated,service_role;
grant execute on function public.marketplace_user_live_restricted(uuid),
  public.marketplace_user_trade_restricted(uuid),public.marketplace_restriction_state(uuid)
  to service_role;
grant execute on function public.my_marketplace_restrictions() to authenticated;

-- Keep the stored auction window/audit untouched. Previously scheduled starts
-- that fall within a restriction never begin; the seller can publish a fresh
-- successor after their own restriction ends, rather than revive an old clock.
create table public.marketplace_suppressed_storefront_starts(
  listing_id uuid primary key references public.sneaker_listings(id) on delete cascade,
  suppressed_at timestamptz not null
);
alter table public.marketplace_suppressed_storefront_starts enable row level security;
revoke all on public.marketplace_suppressed_storefront_starts from public,anon,authenticated,service_role;

create function public.storefront_start_is_suppressed(p_listing uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.marketplace_suppressed_storefront_starts s where s.listing_id=p_listing)
$$;
revoke all on function public.storefront_start_is_suppressed(uuid) from public,anon,authenticated,service_role;
grant execute on function public.storefront_start_is_suppressed(uuid) to anon,authenticated,service_role;

create function public.my_suppressed_storefront_starts()
returns table(listing_id uuid,suppressed_at timestamptz)
language sql stable security definer set search_path='' as $$
  select s.listing_id,s.suppressed_at
  from public.marketplace_suppressed_storefront_starts s join public.sneaker_listings l on l.id=s.listing_id
  where l.seller_id=(select auth.uid())
$$;
revoke all on function public.my_suppressed_storefront_starts() from public,anon,authenticated,service_role;
grant execute on function public.my_suppressed_storefront_starts() to authenticated;

create policy restricted_storefront_start_visibility on public.sneaker_listings as restrictive
  for select to anon,authenticated
  using(not public.storefront_start_is_suppressed(id) or seller_id=(select auth.uid()));

create function public.suppress_restricted_storefront_starts(p_seller uuid,p_start timestamptz,p_end timestamptz)
returns integer language plpgsql set search_path='' as $$
declare suppressed integer;
begin
  with suppressed_listings as (
    insert into public.marketplace_suppressed_storefront_starts(listing_id,suppressed_at)
    select l.id,p_start from public.sneaker_listings l
      where l.seller_id=p_seller and l.status='active' and l.listing_type='timed_auction'
        and l.storefront_starts_at>p_start and (p_end is null or l.storefront_starts_at<p_end)
        and not public.storefront_start_is_suppressed(l.id) and l.moderated_at is null
        and l.high_bidder_id is null and not exists(select 1 from public.orders o where o.listing_id=l.id)
      order by l.id for update of l
      on conflict do nothing returning listing_id
  ), skipped_deliveries as (
    -- Don't leave a future canceled drop as a pending job for the external
    -- cron predicate, and don't record a publication that never occurred.
    update public.storefront_drop_deliveries d
    set email_state='skipped',email_completed_at=p_start,lease_token=null,lease_until=null,
      published_at=null,recognized_at=null
    from suppressed_listings s where d.listing_id=s.listing_id and d.email_state='pending'
    returning d.listing_id
  )
  select count(*)::integer into suppressed from suppressed_listings;
  return suppressed;
end $$;
revoke all on function public.suppress_restricted_storefront_starts(uuid,timestamptz,timestamptz)
  from public,anon,authenticated,service_role;

create function public.set_marketplace_timed_restriction(
  p_actor uuid,p_admin_email text,p_target uuid,p_restriction text,p_duration text,p_reason text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  moment timestamptz;
  until_time timestamptz;
  start_time timestamptz;
  before_start timestamptz;
  before_end timestamptz;
  audit_id uuid;
  room_to_close record;
  room_updates jsonb:='[]'::jsonb;
  changed boolean;
  suppressed_drops integer:=0;
  reason text:=btrim(p_reason);
  flag record;
begin
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
  if p_target is null or p_target=p_actor then raise exception 'Choose an account other than your own'; end if;
  if p_restriction is null or p_restriction not in ('live','trade','account')
    or p_duration is null or p_duration not in ('1h','24h','7d','1mo','1yr','permanent','lift') then
    raise exception 'Choose a supported restriction and duration';
  end if;
  if reason is null or char_length(reason) not between 3 and 500 or reason ~ '[[:cntrl:]]' then
    raise exception 'Enter a moderation reason (3 to 500 characters)';
  end if;

  -- Same account-first lock order as live-start and permanent administration.
  perform 1 from public.marketplace_profiles where id=p_target for update;
  if not found then raise exception 'Account not found'; end if;
  moment:=clock_timestamp();
  insert into public.marketplace_account_moderation(user_id) values(p_target) on conflict do nothing;
  select * into flag from public.marketplace_account_moderation where user_id=p_target for update;
  case p_restriction
    when 'live' then before_start:=flag.live_suspended_at;before_end:=flag.live_suspended_until;
    when 'trade' then before_start:=flag.trade_restricted_at;before_end:=flag.trade_restricted_until;
    when 'account' then before_start:=flag.account_banned_at;before_end:=flag.account_banned_until;
  end case;

  if p_duration='lift' then
    changed:=before_start is not null and (before_end is null or before_end>moment);
  else
    start_time:=moment;
    until_time:=case p_duration
      when '1h' then moment+interval '1 hour'
      when '24h' then moment+interval '24 hours'
      when '7d' then moment+interval '168 hours'
      when '1mo' then ((moment at time zone 'UTC')+interval '1 month') at time zone 'UTC'
      when '1yr' then ((moment at time zone 'UTC')+interval '1 year') at time zone 'UTC'
      else null end;
    if p_duration='permanent' and before_start is not null and before_end is null then start_time:=before_start; end if;
    changed:=start_time is distinct from before_start or until_time is distinct from before_end;
  end if;

  update public.marketplace_account_moderation set
    account_banned_at=case p_restriction when 'account' then start_time else account_banned_at end,
    account_banned_until=case p_restriction when 'account' then until_time else account_banned_until end,
    live_suspended_at=case p_restriction when 'live' then start_time else live_suspended_at end,
    live_suspended_until=case p_restriction when 'live' then until_time else live_suspended_until end,
    trade_restricted_at=case p_restriction when 'trade' then start_time else trade_restricted_at end,
    trade_restricted_until=case p_restriction when 'trade' then until_time else trade_restricted_until end,
    updated_at=moment where user_id=p_target;

  if p_duration<>'lift' and p_restriction in ('trade','account') then
    suppressed_drops:=public.suppress_restricted_storefront_starts(p_target,moment,until_time);
  end if;

  -- Always close a restricted broadcaster safely. Retries can also pick up an
  -- already-stopped room whose remote shutdown hasn't been confirmed yet.
  if p_duration<>'lift' and p_restriction in ('live','account') then
    for room_to_close in select id from public.live_streams where seller_id=p_target and
      (status<>'ended' or (moderation_ended_at is not null and moderation_stream_ended_at is null))
      order by id
    loop
      room_updates:=room_updates||jsonb_build_array(public.moderation_close_live_room(room_to_close.id));
    end loop;
  end if;

  insert into public.marketplace_moderation_actions(actor_id,action,target_user_id,reason,detail)
  values(p_actor,case p_duration when 'lift' then 'lift_timed_restriction' else 'set_timed_restriction' end,p_target,reason,
    jsonb_build_object('restriction',p_restriction,'active',start_time is not null,
      'startedAt',start_time,'expiresAt',until_time,'permanent',start_time is not null and until_time is null,
      'duration',p_duration,'changed',changed,'roomCount',jsonb_array_length(room_updates),'suppressedDrops',suppressed_drops))
  returning id into audit_id;

  return jsonb_build_object('auditId',audit_id,'userId',p_target,'restriction',p_restriction,'active',start_time is not null,
    'startedAt',start_time,'expiresAt',until_time,'permanent',start_time is not null and until_time is null,
    'changed',changed,'roomResults',room_updates,'suppressedDrops',suppressed_drops);
end $$;
revoke all on function public.set_marketplace_timed_restriction(uuid,text,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.set_marketplace_timed_restriction(uuid,text,uuid,text,text,text)
  to service_role;

create or replace function public.ensure_marketplace_live_access(p_user uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.marketplace_profiles where id=p_user for update;
  if not found or public.marketplace_account_is_banned(p_user) or public.marketplace_user_live_restricted(p_user) then
    raise exception 'Your account cannot broadcast. Contact SoldKicks support.';
  end if;
end $$;

create function public.guard_marketplace_listing_creation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' and new.storefront_starts_at>clock_timestamp() then
    -- Serialize creation of future starts with a concurrent timed restriction.
    perform 1 from public.marketplace_profiles where id=new.seller_id for key share;
  end if;
  if public.marketplace_account_is_banned(new.seller_id) or public.marketplace_user_trade_restricted(new.seller_id) then
    raise exception 'This account is restricted from creating or restarting listings';
  end if;
  return new;
end $$;
revoke all on function public.guard_marketplace_listing_creation() from public,anon,authenticated,service_role;
create trigger marketplace_restricted_new_listing before insert on public.sneaker_listings
  for each row execute function public.guard_marketplace_listing_creation();
create trigger marketplace_restricted_new_flash before update of stream_id,status,live_round_started_at
  on public.sneaker_listings for each row when(new.listing_type='live_auction' and new.status='active'
    and (old.status<>'active' or old.stream_id is distinct from new.stream_id
      or old.live_round_started_at is distinct from new.live_round_started_at))
  execute function public.guard_marketplace_listing_creation();

create or replace function public.guard_listing_transaction() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.guard_unmoderated_listing(new.listing_id);
  if tg_table_name='bids' then
    if not public.marketplace_listing_allows_new_trade(new.listing_id,new.bidder_id)
      or public.marketplace_user_trade_restricted(new.bidder_id) then
      raise exception 'This listing is unavailable or the account is restricted from bidding';
    end if;
  elsif not public.marketplace_listing_allows_new_trade(new.listing_id,new.buyer_id) then
    raise exception 'This listing is unavailable';
  elsif tg_table_name='live_bid_holds' and public.marketplace_user_trade_restricted(new.buyer_id) then
    raise exception 'This account is restricted from bidding';
  end if;
  return new;
end $$;

-- Additional raw client fences. Order messages, refund cases, shipment and
-- delivery confirmation keep their existing participant-scoped support rules.
create policy marketplace_trade_restricted_listing_update on public.sneaker_listings as restrictive
  for update to authenticated using(not coalesce(((select public.my_marketplace_restrictions())->'trade'->>'active')::boolean,false))
  with check(not coalesce(((select public.my_marketplace_restrictions())->'trade'->>'active')::boolean,false));
create policy marketplace_trade_restricted_listing_delete on public.sneaker_listings as restrictive
  for delete to authenticated using(not coalesce(((select public.my_marketplace_restrictions())->'trade'->>'active')::boolean,false));
create policy marketplace_banned_public_profile_edit on public.marketplace_profiles as restrictive
  for update to authenticated using(not (select account_banned from public.my_marketplace_moderation()))
  with check(not (select account_banned from public.my_marketplace_moderation()));
create policy marketplace_banned_new_dropwatch_follow on public.dropwatch_follows as restrictive
  for insert to authenticated with check(not (select account_banned from public.my_marketplace_moderation()));


create or replace function public.moderate_live_marketplace(
  p_actor uuid,p_admin_email text,p_action text,p_reason text,
  p_room uuid default null,p_target uuid default null,p_message bigint default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item public.live_chat;
  room_record public.live_streams;
  room_updates jsonb:='[]'::jsonb;
  moderation_id uuid;
  target uuid:=p_target;
  actual_room uuid:=p_room;
  affected boolean:=false;
  moment timestamptz:=clock_timestamp();
begin
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
  if p_reason is null or char_length(btrim(p_reason)) not between 3 and 500 or p_reason ~ '[[:cntrl:]]' then
    raise exception 'Enter a moderation reason (3 to 500 characters)';
  end if;
  case p_action
  when 'force_end' then
    room_updates:=jsonb_build_array(public.moderation_close_live_room(p_room));
    select seller_id into target from public.live_streams where id=p_room;
    affected:=coalesce((room_updates->0->>'changed')::boolean,false);
  when 'delete_chat' then
    select * into item from public.live_chat where id=p_message for update;
    if item.id is null or (p_room is not null and p_room is distinct from item.stream_id) then
      raise exception 'Message not found in this room';
    end if;
    target:=item.author_id;
    actual_room:=item.stream_id;
    delete from public.live_chat where id=item.id;
    affected:=true;
  when 'mute_chat', 'unmute_chat' then
    select * into room_record from public.live_streams where id=p_room for update;
    if room_record.id is null or p_target is null or p_target=p_actor or
      not exists(select 1 from public.marketplace_profiles where id=p_target) then
      raise exception 'Choose a valid room and a user other than yourself';
    end if;
    if p_action='mute_chat' then
      if room_record.status<>'live' then raise exception 'This live room is closed'; end if;
      insert into public.marketplace_live_chat_mutes(room_id,user_id) values(p_room,p_target) on conflict do nothing;
      affected:=found;
    else
      delete from public.marketplace_live_chat_mutes where room_id=p_room and user_id=p_target;
      affected:=found;
    end if;
  when 'suspend_live','restore_live','ban_account','unban_account' then
    if p_target is null or p_target=p_actor then raise exception 'Choose an account other than your own'; end if;
    perform 1 from public.marketplace_profiles where id=p_target for update;
    if not found then raise exception 'Account not found'; end if;
    insert into public.marketplace_account_moderation(user_id) values(p_target) on conflict do nothing;
    update public.marketplace_account_moderation set
      account_banned_at=case p_action when 'ban_account' then coalesce(account_banned_at,moment)
        when 'unban_account' then null else account_banned_at end,
      account_banned_until=case when p_action in ('ban_account','unban_account') then null else account_banned_until end,
      live_suspended_at=case p_action when 'suspend_live' then coalesce(live_suspended_at,moment)
        when 'restore_live' then null else live_suspended_at end,
      live_suspended_until=case when p_action in ('suspend_live','restore_live') then null else live_suspended_until end,
      updated_at=moment where user_id=p_target;
    affected:=true;
    if p_action='ban_account' then
      perform public.suppress_restricted_storefront_starts(p_target,moment,null);
    end if;
    if p_action in ('suspend_live','ban_account') then
      for room_record in select * from public.live_streams where seller_id=p_target and
        (status<>'ended' or (moderation_ended_at is not null and moderation_stream_ended_at is null))
        order by id
      loop
        room_updates:=room_updates||jsonb_build_array(public.moderation_close_live_room(room_record.id));
      end loop;
    end if;
  else raise exception 'Unknown moderation action';
  end case;
  insert into public.marketplace_moderation_actions(actor_id,action,room_id,target_user_id,message_id,reason,detail)
    values(p_actor,p_action,actual_room,target,p_message,btrim(p_reason),
      jsonb_build_object('changed',affected,'roomCount',jsonb_array_length(room_updates)))
    returning id into moderation_id;
  return jsonb_build_object('auditId',moderation_id,'roomResults',room_updates,
    'changed',affected,'removedMessageId',case when p_action='delete_chat' then p_message::text end);
end $$;

create or replace function public.change_my_username(p_name text) returns void
language plpgsql security definer set search_path='' as $$
declare chosen text := trim(p_name);
begin
  if public.marketplace_account_is_banned((select auth.uid())) then raise exception 'This account cannot edit its public profile'; end if;
  if chosen is null or chosen collate "C" !~ '^[A-Za-z0-9_]{3,24}$' then
    raise exception using errcode='22023',message='Invalid username';
  end if;
  update public.marketplace_profiles set username=chosen where id=auth.uid();
  if not found then raise exception 'Sign in to change your username'; end if;
end $$;

create function public.guard_marketplace_new_review() returns trigger
language plpgsql security definer set search_path='' as $$
declare reviewer uuid;
begin
  select buyer_id into reviewer from public.orders where id=new.order_id;
  if public.marketplace_account_is_banned(reviewer) then raise exception 'This account cannot post a review'; end if;
  return new;
end $$;
revoke all on function public.guard_marketplace_new_review() from public,anon,authenticated,service_role;
create trigger marketplace_banned_new_review before insert on public.seller_reviews
  for each row execute function public.guard_marketplace_new_review();

create or replace function public.marketplace_listing_allows_new_trade(p_listing uuid,p_buyer uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(
    select 1 from public.sneaker_listings l where l.id=p_listing and l.moderated_at is null and l.live_moderated_at is null
      and not public.storefront_start_is_suppressed(l.id) and not public.marketplace_account_is_banned(l.seller_id)
      and (p_buyer is null or not public.marketplace_account_is_banned(p_buyer))
  )
$$;

create or replace function public.marketplace_rotated_items(
  p_category text, p_type text, p_search text, p_limit integer, p_offset integer
)
returns jsonb language sql stable security invoker set search_path='' as $$
  with eligible as materialized (
    select l.id, l.seller_id,
      row_number() over (partition by l.seller_id order by l.created_at desc, l.id desc) as seller_round
    from public.sneaker_listings l
    where l.status='active'
      and not public.storefront_start_is_suppressed(l.id)
      and l.listing_type in ('buy_now','timed_auction')
      and (l.ends_at is null or l.ends_at > now())
      and (l.storefront_starts_at is null or l.storefront_starts_at <= now())
      and (p_type='all' or l.listing_type=p_type)
      and l.product_category=p_category
      and not exists (
        select 1 from regexp_split_to_table(left(coalesce(p_search,''),100),'\s+') as term(value)
        where strpos(lower(concat_ws(' ',l.brand,l.model_name,l.style_code_sku,l.condition)),lower(term.value))=0
          and term.value <> ''
      )
  ), sellers as (
    select seller_id, row_number() over (order by seller_id)-1 as slot,
      count(*) over () as seller_count
    from (select distinct seller_id from eligible) as distinct_sellers
  ), page as (
    select e.id,e.seller_round,
      -- Cyclic rather than random: the leading seller changes daily, so each gets first exposure.
      (s.slot+(timezone('UTC',now())::date-date '2000-01-01')) % s.seller_count as display_slot
    from eligible e join sellers s using (seller_id)
    order by e.seller_round,display_slot
    limit least(25,greatest(0,coalesce(p_limit,11)))
    offset least(100000,greatest(0,coalesce(p_offset,0)))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',l.id,'seller_id',l.seller_id,'is_official',l.is_official,
    'brand',l.brand,'model_name',l.model_name,'photo_urls',l.photo_urls,
    'price_cents',l.price_cents,'high_bid_cents',l.high_bid_cents,'listing_type',l.listing_type,
    'us_size',l.us_size,'size_system',l.size_system,'product_category',l.product_category,'apparel_size',l.apparel_size,
    'seller',case when p.id is null then null else jsonb_build_object('username',p.username) end
  ) order by page.seller_round,page.display_slot),'[]'::jsonb)
  from page join public.sneaker_listings l on l.id=page.id
  left join public.marketplace_profiles p on p.id=l.seller_id
$$;

create or replace function public.relist_storefront_bid(
  p_seller uuid,p_listing uuid,p_starts_at timestamptz,p_duration_seconds integer
)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  item public.sneaker_listings;
  successor uuid;
  moment timestamptz;
  starts timestamptz;
begin
  select * into item from public.sneaker_listings where id=p_listing for update;
  moment := clock_timestamp();
  if item.id is null or item.seller_id is distinct from p_seller or item.storefront_starts_at is null
     or item.status<>'active' then raise exception 'This storefront bid is unavailable'; end if;
  if item.ends_at>moment and not public.storefront_start_is_suppressed(item.id) then
    raise exception 'Wait until the storefront bid has closed';
  end if;
  if exists(select 1 from public.storefront_preview_settlements where listing_id=p_listing and state<>'expired')
    or (not exists(select 1 from public.storefront_preview_settlements where listing_id=p_listing)
      and item.ends_at>moment-interval '24 hours' and exists(
        select 1 from public.bids b join public.storefront_preview_bid_consents c on c.bid_id=b.id
        where b.listing_id=p_listing and b.bidder_id=item.high_bidder_id and b.amount_cents=item.high_bid_cents
      )) then
    raise exception 'Wait until the storefront preview payment is resolved before relisting';
  end if;
  if not exists(select 1 from public.marketplace_profiles where id=p_seller and seller_verified) then
    raise exception 'Complete seller verification before relisting';
  end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status not in ('expired','failed','cancelled')) then
    raise exception 'This listing already has a checkout or an order';
  end if;
  if exists(select 1 from public.sneaker_listings where storefront_relisted_from=p_listing) then
    raise exception 'This storefront bid has already been relisted';
  end if;
  if p_duration_seconds is null or p_duration_seconds not between 30 and 604800 then
    raise exception 'Choose a duration from 30 seconds to 7 days';
  end if;
  if p_starts_at is not null and (not pg_catalog.isfinite(p_starts_at) or p_starts_at<moment-interval '5 seconds') then
    raise exception 'Choose a start time in the future or start now';
  end if;
  starts := greatest(moment,p_starts_at);

  -- Copy merchandise, not bids, payments, ownership, or the old timer.
  insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,size_system,
    main_color,us_size,condition,box_status,photo_urls,listing_type,price_cents,status,
    description,retail_price_cents,product_category,apparel_size,storefront_starts_at,
    storefront_duration_seconds,ends_at,storefront_relisted_from)
  values(p_seller,item.brand,item.model_name,item.style_code_sku,item.size_system,
    item.main_color,item.us_size,item.condition,item.box_status,item.photo_urls,'timed_auction',
    item.price_cents,'active',item.description,item.retail_price_cents,item.product_category,
    item.apparel_size,starts,p_duration_seconds,starts+p_duration_seconds*interval '1 second',item.id)
  returning id into successor;
  return successor;
end $$;

create or replace function public.list_storefront_bid_inquiries(p_listing uuid,p_skip integer default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  clock_now timestamptz:=clock_timestamp();
  response jsonb;
begin
  if actor is null then raise exception using errcode='PT401',message='Log in to continue.'; end if;

  with page as materialized (
    select t.id,t.bumped_at,other.username
    from soldkicks_bid_inquiries_private.threads t
    left join public.marketplace_profiles other on other.id=case when t.seller_id=actor then t.buyer_id else t.seller_id end
    where t.listing_id=p_listing and (t.buyer_id=actor or t.seller_id=actor)
    order by t.bumped_at desc,t.id desc
    limit 21 offset least(10000,greatest(0,coalesce(p_skip,0)))
  )
  select jsonb_build_object(
    'accepting',exists(
      select 1 from public.sneaker_listings l
      where l.id=p_listing and l.seller_id<>actor and not l.is_official and l.status='active'
        and l.moderated_at is null and not public.storefront_start_is_suppressed(l.id) and not public.marketplace_account_is_banned(l.seller_id)
        and not public.marketplace_account_is_banned(actor)
        and l.listing_type='timed_auction' and l.storefront_bid_messages_enabled
        and l.storefront_starts_at<=clock_now and l.ends_at>clock_now
    ),
    'threads',coalesce((
      select jsonb_agg(jsonb_build_object('id',x.id,'username',x.username,'updatedAt',x.bumped_at)
                        order by x.bumped_at desc,x.id desc)
      from (select * from page order by bumped_at desc,id desc limit 20) x
    ),'[]'::jsonb),
    'hasMore',(select count(*)>20 from page)
  ) into response;
  return response;
end $$;

create or replace function public.guard_moderated_buyer_inquiry() returns trigger
language plpgsql security definer set search_path='' as $$
declare item uuid;
begin
  select listing_id into item from soldkicks_bid_inquiries_private.threads
  where id=new.thread_id and buyer_id=new.author_id;
  if item is not null then
    begin
      perform public.guard_unmoderated_listing(item);
      if public.storefront_start_is_suppressed(item) then raise exception 'Listing unavailable'; end if;
    exception when raise_exception then
      raise exception using errcode='PT409',message='This listing is not accepting questions.';
    end;
  end if;
  return new;
end $$;

create or replace function public.claim_storefront_scheduled_drops(p_limit integer default 8)
returns table(listing_id uuid,seller_id uuid,published_at timestamptz,ends_at timestamptz,lease_token uuid)
language plpgsql security invoker set search_path='' as $$
declare moment timestamptz:=clock_timestamp();
begin
  -- If the endpoint missed an entire short auction, retain the private
  -- publication receipt but don't send a misleading late "now live" email.
  with ended as (
    select d.listing_id from public.storefront_drop_deliveries d
      where d.email_state='pending' and not public.storefront_start_is_suppressed(d.listing_id) and d.ends_at<=moment and (d.lease_until is null or d.lease_until<=moment)
      order by d.ends_at,d.listing_id limit 100 for update skip locked
  )
  update public.storefront_drop_deliveries d set
    published_at=d.starts_at,recognized_at=coalesce(d.recognized_at,moment),
    email_state='skipped',email_completed_at=moment,lease_token=null,lease_until=null
    from ended where d.listing_id=ended.listing_id;
  return query
  with jobs as (
    select d.listing_id from public.storefront_drop_deliveries d
      where d.email_state='pending' and not public.storefront_start_is_suppressed(d.listing_id) and d.starts_at<=moment and d.ends_at>moment
        and d.next_email_at<=moment and (d.lease_until is null or d.lease_until<=moment)
      order by d.next_email_at,d.listing_id limit greatest(1,least(coalesce(p_limit,8),16)) for update skip locked
  )
  update public.storefront_drop_deliveries d set
    published_at=d.starts_at,recognized_at=coalesce(d.recognized_at,moment),
    lease_token=gen_random_uuid(),lease_until=moment+interval '90 seconds',email_attempts=d.email_attempts+1
    from jobs where d.listing_id=jobs.listing_id
    returning d.listing_id,d.seller_id,d.published_at,d.ends_at,d.lease_token;
end
$$;

commit;
