begin;
set local lock_timeout='5s';

alter table public.sneaker_listings add column storefront_drop_notify_requested boolean not null default false,
  add constraint storefront_drop_notify_shape check(
    not storefront_drop_notify_requested or
    (storefront_starts_at is not null and ends_at is not null and listing_type='timed_auction' and not is_official)
  );

-- One immutable schedule and stable idempotency key per listing. This ledger
-- watches the existing clock-based publish rule; it never gates visibility.
create table public.storefront_drop_deliveries(
  listing_id uuid primary key references public.sneaker_listings(id) on delete cascade,
  seller_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  published_at timestamptz,
  recognized_at timestamptz,
  email_state text not null default 'pending' check(email_state in ('pending','sent','skipped')),
  email_attempts integer not null default 0 check(email_attempts>=0),
  next_email_at timestamptz not null,
  lease_token uuid,
  lease_until timestamptz,
  email_completed_at timestamptz,
  check(ends_at>=starts_at),
  check((published_at is null)=(recognized_at is null)),
  check(published_at is null or published_at=starts_at),
  check((lease_token is null)=(lease_until is null)),
  check((email_state='pending')=(email_completed_at is null)),
  check(email_state='pending' or lease_token is null)
);
alter table public.storefront_drop_deliveries enable row level security;
revoke all on public.storefront_drop_deliveries from public,anon,authenticated,service_role;
grant select,insert,update on public.storefront_drop_deliveries to service_role;
create index storefront_drop_pending_time on public.storefront_drop_deliveries(next_email_at,listing_id)
  where email_state='pending';
create index storefront_drop_inbox on public.storefront_drop_deliveries(seller_id,starts_at desc,listing_id);

create function public.enqueue_storefront_scheduled_drop() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.storefront_drop_notify_requested and new.storefront_starts_at>clock_timestamp() then
    insert into public.storefront_drop_deliveries(listing_id,seller_id,starts_at,ends_at,next_email_at)
    values(new.id,new.seller_id,new.storefront_starts_at,new.ends_at,new.storefront_starts_at)
    on conflict do nothing;
  end if;
  return new;
end
$$;
revoke all on function public.enqueue_storefront_scheduled_drop() from public,anon,authenticated;
grant execute on function public.enqueue_storefront_scheduled_drop() to service_role;
create trigger storefront_enqueue_scheduled_drop after insert on public.sneaker_listings
  for each row execute function public.enqueue_storefront_scheduled_drop();

-- An active scheduled drop can be ended from My Listings before an email
-- lease is processed. Keep the queue cutoff aligned with the actual listing.
create function public.shorten_storefront_drop_delivery() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.storefront_starts_at is not null and new.ends_at<old.ends_at then
    update public.storefront_drop_deliveries set ends_at=new.ends_at
      where listing_id=new.id and ends_at>new.ends_at;
  end if;
  return new;
end
$$;
revoke all on function public.shorten_storefront_drop_delivery() from public,anon,authenticated;
grant execute on function public.shorten_storefront_drop_delivery() to service_role;
create trigger storefront_shorten_drop_delivery after update of ends_at on public.sneaker_listings
  for each row execute function public.shorten_storefront_drop_delivery();

-- Backfill only still-future timed listings that existed before the opt-in column.
insert into public.storefront_drop_deliveries(listing_id,seller_id,starts_at,ends_at,next_email_at)
select l.id,l.seller_id,l.storefront_starts_at,l.ends_at,l.storefront_starts_at
  from public.sneaker_listings l
  where l.storefront_starts_at>clock_timestamp() and l.ends_at>l.storefront_starts_at
    and l.listing_type='timed_auction' and l.status='active' and not l.is_official
  on conflict do nothing;

create function public.claim_storefront_scheduled_drops(p_limit integer default 8)
returns table(listing_id uuid,seller_id uuid,published_at timestamptz,ends_at timestamptz,lease_token uuid)
language plpgsql security invoker set search_path='' as $$
declare moment timestamptz:=clock_timestamp();
begin
  -- If the endpoint missed an entire short auction, retain the private
  -- publication receipt but don't send a misleading late "now live" email.
  with ended as (
    select d.listing_id from public.storefront_drop_deliveries d
      where d.email_state='pending' and d.ends_at<=moment and (d.lease_until is null or d.lease_until<=moment)
      order by d.ends_at,d.listing_id limit 100 for update skip locked
  )
  update public.storefront_drop_deliveries d set
    published_at=d.starts_at,recognized_at=coalesce(d.recognized_at,moment),
    email_state='skipped',email_completed_at=moment,lease_token=null,lease_until=null
    from ended where d.listing_id=ended.listing_id;
  return query
  with jobs as (
    select d.listing_id from public.storefront_drop_deliveries d
      where d.email_state='pending' and d.starts_at<=moment and d.ends_at>moment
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

create function public.finish_storefront_scheduled_drop(p_listing uuid,p_lease uuid,p_result text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare moment timestamptz:=clock_timestamp();
begin
  if p_result is null or p_result not in ('sent','retry','skipped') then return false; end if;
  update public.storefront_drop_deliveries d set
    lease_token=null,lease_until=null,
    email_state=case when p_result='retry' and d.ends_at<=moment then 'skipped'
      when p_result='retry' then 'pending' else p_result end,
    email_completed_at=case when p_result='retry' and d.ends_at>moment then null else moment end,
    next_email_at=case when p_result='retry' then moment+make_interval(secs=>least(900,5*(1<<least(d.email_attempts,8))))
      else d.next_email_at end
  where d.listing_id=p_listing and d.lease_token=p_lease and d.email_state='pending';
  return found;
end
$$;

-- The private notification appears at the real opening timestamp even if the
-- email worker is between runs. Only the recipient reads it; no email data is returned.
create function public.my_storefront_drop_notifications()
returns table(listing_id uuid,seller_id uuid,published_at timestamptz,ends_at timestamptz)
language sql stable security definer set search_path='' as $$
  select d.listing_id,d.seller_id,d.starts_at as published_at,d.ends_at from public.storefront_drop_deliveries d
    where d.seller_id=(select auth.uid()) and d.starts_at<=statement_timestamp()
    order by d.starts_at desc,d.listing_id limit 20
$$;

revoke all on function public.claim_storefront_scheduled_drops(integer),
  public.finish_storefront_scheduled_drop(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.claim_storefront_scheduled_drops(integer),
  public.finish_storefront_scheduled_drop(uuid,uuid,text) to service_role;
revoke all on function public.my_storefront_drop_notifications() from public,anon;
grant execute on function public.my_storefront_drop_notifications() to authenticated;
commit;
