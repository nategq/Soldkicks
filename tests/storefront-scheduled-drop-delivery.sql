-- Disposable fixture for due-only publication receipts and scoped private inbox.
begin;
insert into auth.users(id) values
  (md5('drop-owner')::uuid),(md5('drop-other')::uuid);
insert into public.sneaker_listings(
  id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,
  storefront_starts_at,storefront_duration_seconds,ends_at,storefront_drop_notify_requested
)
select md5('schedule-'||idx)::uuid,md5('drop-owner')::uuid,'Jordan','Fixture',9,array['/fixture.webp'],
  'timed_auction',10000,'active',starts,30,starts+interval '30 seconds',notify
from (select column1 as idx,column2 as starts,column3 as notify from (values
  (1,clock_timestamp()+interval '20 seconds',true),
  (2,clock_timestamp()-interval '3 minutes',true),
  (3,clock_timestamp()+interval '1 hour',false)
) v) fixtures;
set local role authenticated;
select set_config('request.jwt.claim.sub',md5('drop-owner')::uuid::text,true);
do $$
begin
  assert not exists(select 1 from public.my_storefront_drop_notifications()),'future listings must not notify before opening';
  assert not has_table_privilege('public.storefront_drop_deliveries','select');
  assert not has_function_privilege('public.claim_storefront_scheduled_drops(integer)','execute');
end
$$;
reset role;
set local role service_role;
do $$
begin
  assert (select count(*) from public.storefront_drop_deliveries where seller_id=md5('drop-owner')::uuid)=1,
    'historical or unselected rows should not produce alerts';
  assert not exists(select 1 from public.claim_storefront_scheduled_drops(8));
end
$$;
reset role;
-- Simulate passage of time on the isolated job (PGlite submits this whole
-- fixture as one statement-timestamp batch; we never change the listing).
set local role service_role;
update public.storefront_drop_deliveries
  set starts_at=statement_timestamp()-interval '1 second',
      ends_at=clock_timestamp()+interval '30 seconds',next_email_at=statement_timestamp()-interval '1 second'
  where listing_id=md5('schedule-1')::uuid;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub',md5('drop-owner')::uuid::text,true);
do $$
begin
  assert exists(select 1 from public.my_storefront_drop_notifications() where listing_id=md5('schedule-1')::uuid),
    'notification is visible exactly once before the email worker runs';
  perform set_config('request.jwt.claim.sub',md5('drop-other')::uuid::text,true);
  assert not exists(select 1 from public.my_storefront_drop_notifications()),'another seller cannot see the private receipt';
end
$$;
reset role;
set local role service_role;
do $$
declare first_token uuid;
declare retry_token uuid;
declare drop_id uuid:=md5('schedule-1')::uuid;
declare exact_open timestamptz;
begin
  select j.lease_token,j.published_at into first_token,exact_open from public.claim_storefront_scheduled_drops(8) j;
  assert first_token is not null;
  assert (select d.starts_at from public.storefront_drop_deliveries d where d.listing_id=drop_id)=exact_open;
  assert not exists(select 1 from public.claim_storefront_scheduled_drops(8)), 'leased event cannot be claimed twice';
  assert not public.finish_storefront_scheduled_drop(drop_id,gen_random_uuid(),'sent');
  assert public.finish_storefront_scheduled_drop(drop_id,first_token,'retry');
  assert not exists(select 1 from public.claim_storefront_scheduled_drops(8)), 'retry observes backoff';
  update public.storefront_drop_deliveries set next_email_at=clock_timestamp()-interval '1 second' where listing_id=drop_id;
  select j.lease_token into retry_token from public.claim_storefront_scheduled_drops(8) j;
  assert retry_token is not null and retry_token<>first_token;
  assert not public.finish_storefront_scheduled_drop(drop_id,first_token,'sent');
  assert public.finish_storefront_scheduled_drop(drop_id,retry_token,'sent');
  assert not exists(select 1 from public.claim_storefront_scheduled_drops(8)), 'successful event is never retried';
  assert (select email_attempts=2 and email_state='sent' from public.storefront_drop_deliveries where listing_id=drop_id);
  insert into public.storefront_drop_deliveries(listing_id,seller_id,starts_at,ends_at,next_email_at)
    select id,seller_id,storefront_starts_at,ends_at,storefront_starts_at from public.sneaker_listings
    where id=md5('schedule-2')::uuid;
  assert not exists(select 1 from public.claim_storefront_scheduled_drops(8)), 'expired jobs never send a late go-live email';
  assert exists(select 1 from public.storefront_drop_deliveries where listing_id=md5('schedule-2')::uuid
    and email_state='skipped' and published_at=starts_at), 'expired queues keep actual publication history';
end
$$;
reset role;
-- Exercise the real early-end function against a scheduled notification.
update public.marketplace_profiles set seller_verified=true where id=md5('drop-owner')::uuid;
set local role service_role;
do $$
declare listing uuid:=md5('schedule-ended-early')::uuid;
declare seller uuid:=md5('drop-owner')::uuid;
declare starts timestamptz:=clock_timestamp()+interval '300 milliseconds';
declare effective_end timestamptz;
begin
  insert into public.sneaker_listings(
    id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,
    storefront_starts_at,storefront_duration_seconds,ends_at,storefront_drop_notify_requested
  ) values(listing,seller,'Jordan','Early close fixture',9,array['/fixture.webp'],'timed_auction',10000,'active',
    starts,30,starts+interval '30 seconds',true);
  perform pg_sleep(.35);
  select e.ends_at into effective_end from public.end_storefront_bid_now(seller,listing) e;
  assert effective_end is not null;
  assert exists(select 1 from public.storefront_drop_deliveries d where d.listing_id=listing and d.ends_at=effective_end),
    'Early-end must atomically shorten the email cutoff';
  assert not exists(select 1 from public.claim_storefront_scheduled_drops(8)),
    'Ended drop must not send a stale notice';
  assert exists(select 1 from public.storefront_drop_deliveries d where d.listing_id=listing and d.email_state='skipped');
end $$;
reset role;
rollback;
