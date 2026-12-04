begin;
set local lock_timeout='5s';

create schema if not exists soldkicks_notifications_private;
revoke all on schema soldkicks_notifications_private from public,anon,authenticated;
grant usage on schema soldkicks_notifications_private to service_role;

create table soldkicks_notifications_private.events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('auction-win','auction-outbid','listing-live','order-buyer-reply','order-seller-reply')),
  identity_key text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  entity_id uuid not null,
  room_id uuid,
  round_start timestamptz,
  available_at timestamptz not null default now(),
  expires_at timestamptz not null,
  finished_at timestamptz,
  unique(kind,identity_key)
);
alter table soldkicks_notifications_private.events enable row level security;
revoke all on table soldkicks_notifications_private.events from public,anon,authenticated;
grant select, update, delete on soldkicks_notifications_private.events to service_role;
create index events_ready on soldkicks_notifications_private.events(available_at,expires_at)
  where finished_at is null;

-- Only committed listing transitions can schedule an alert. No message body, customer
-- name, addresses, or payment data are copied to the notification queue.
create function soldkicks_notifications_private.listing_event() returns trigger
language plpgsql security definer set search_path='' as $$
declare instant timestamptz := clock_timestamp(); round_key text;
begin
  if not new.is_official and new.status='active' and (tg_op='INSERT' or old.status is distinct from new.status) then
    insert into soldkicks_notifications_private.events(kind,identity_key,user_id,entity_id,expires_at)
    values('listing-live',new.id::text,new.seller_id,new.id,instant+interval '2 hours')
    on conflict(kind,identity_key) do nothing;
  end if;
  if tg_op<>'UPDATE' or new.listing_type<>'live_auction' or new.status<>'active' then return new; end if;
  round_key:=new.id::text||':'||coalesce(extract(epoch from new.live_round_started_at)::text,'initial');
  if old.high_bidder_id is distinct from new.high_bidder_id and old.high_bidder_id is not null
     and new.high_bidder_id is not null and new.high_bid_cents>old.high_bid_cents then
    insert into soldkicks_notifications_private.events(kind,identity_key,user_id,entity_id,room_id,round_start,available_at,expires_at)
    values('auction-outbid',round_key||':'||old.high_bidder_id::text,old.high_bidder_id,new.id,new.stream_id,new.live_round_started_at,
      instant,instant+interval '10 minutes')
    on conflict(kind,identity_key) do nothing;
  end if;
  if new.high_bidder_id is not null and new.ends_at is not null
     and (old.high_bidder_id is distinct from new.high_bidder_id or old.ends_at is distinct from new.ends_at) then
    -- Schedule the final bidder provisionally. Claim-time validation skips
    -- stale candidates, including a reopened round or already-paid item.
    insert into soldkicks_notifications_private.events(kind,identity_key,user_id,entity_id,room_id,round_start,available_at,expires_at)
    values('auction-win',round_key,new.high_bidder_id,new.id,new.stream_id,new.live_round_started_at,new.ends_at,new.ends_at+interval '2 hours')
    on conflict(kind,identity_key) do update
      set user_id=excluded.user_id,room_id=excluded.room_id,available_at=excluded.available_at,expires_at=excluded.expires_at
      where soldkicks_notifications_private.events.finished_at is null;
  end if;
  return new;
end $$;
revoke all on function soldkicks_notifications_private.listing_event() from public,anon,authenticated;
create trigger soldkicks_marketplace_listing_event
after insert or update of status,high_bidder_id,ends_at on public.sneaker_listings
for each row execute function soldkicks_notifications_private.listing_event();

create function soldkicks_notifications_private.order_message_event() returns trigger
language plpgsql security definer set search_path='' as $$
declare recipient uuid; event_kind text; order_row public.orders;
begin
  select * into order_row from public.orders where id=new.order_id;
  if order_row.buyer_id=new.author_id then
    recipient:=order_row.seller_id;event_kind:='order-buyer-reply';
  elsif order_row.seller_id=new.author_id then
    recipient:=order_row.buyer_id;event_kind:='order-seller-reply';
  end if;
  if recipient is not null and recipient<>new.author_id then
    -- Coalesce a burst of messages in the same order/recipient/minute.
    insert into soldkicks_notifications_private.events(kind,identity_key,user_id,entity_id,available_at,expires_at)
    values(event_kind,new.order_id::text||':'||recipient::text||':'||floor(extract(epoch from clock_timestamp())/60),
      recipient,new.order_id,clock_timestamp()+interval '1 minute',clock_timestamp()+interval '1 hour')
    on conflict(kind,identity_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function soldkicks_notifications_private.order_message_event() from public,anon,authenticated;
create trigger soldkicks_marketplace_message_event
after insert on public.order_messages
for each row execute function soldkicks_notifications_private.order_message_event();

create function public.soldkicks_claim_marketplace_events()
returns table(id uuid,kind text,user_id uuid,entity_id uuid,room_id uuid)
language plpgsql security invoker set search_path='' as $$
begin
  delete from soldkicks_notifications_private.events e where e.expires_at<clock_timestamp()-interval '1 day';
  return query with locked as (
    select e.id from soldkicks_notifications_private.events e
    where e.finished_at is null and e.available_at<=clock_timestamp() and e.expires_at>clock_timestamp()
      and (e.kind not in ('auction-win','auction-outbid','listing-live') or exists (
        select 1 from public.sneaker_listings l where l.id=e.entity_id and l.status='active'
          and (e.kind='listing-live' and l.seller_id=e.user_id or
            l.listing_type='live_auction' and l.live_round_started_at is not distinct from e.round_start
              and (e.kind='auction-win' and l.high_bidder_id=e.user_id and l.ends_at<=clock_timestamp()
                or e.kind='auction-outbid' and l.high_bidder_id is distinct from e.user_id))
      ))
    order by case when e.kind='auction-win' then 0 else 1 end,e.available_at
    limit 4 for update of e skip locked
  )
  update soldkicks_notifications_private.events e set available_at=clock_timestamp()+interval '4 minutes'
  from locked where e.id=locked.id returning e.id,e.kind,e.user_id,e.entity_id,e.room_id;
end $$;

create function public.soldkicks_finish_marketplace_event(p_id uuid)
returns void language sql security invoker set search_path='' as $$
  update soldkicks_notifications_private.events set finished_at=clock_timestamp() where id=p_id and finished_at is null;
$$;
revoke all on function public.soldkicks_claim_marketplace_events(),public.soldkicks_finish_marketplace_event(uuid) from public,anon,authenticated;
grant execute on function public.soldkicks_claim_marketplace_events(),public.soldkicks_finish_marketplace_event(uuid) to service_role;

commit;
