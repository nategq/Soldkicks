-- Sandbox-only merch presentation verification. Do not apply the production
-- candidate here. The single approved fixture room is an existing public
-- synthetic room owned by one of the historical isolated Sandbox test hosts.
-- No production namespaces, payment secrets, Stripe calls or stock writes.
begin;
set local lock_timeout='3s';
set local statement_timeout='15s';

do $install$
begin
  if current_setting('soldkicks.merch_sandbox_install_scope',true)
       is distinct from 'uorfkmptxsgwdkezacyc:room-merch-presentation-only-v1'
     or coalesce(current_setting('soldkicks.merch_sandbox_room',true),'') !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
     or to_regnamespace('soldkicks_auction_direct') is not null
     or to_regnamespace('soldkicks_live_room_merch') is not null
     or not exists(select 1 from soldkicks_auction_multi_test.scope s where s.singleton and not s.livemode
       and s.database_ref='uorfkmptxsgwdkezacyc' and s.platform='acct_1UhOA1LgC2aFSiLC'
       and s.origin=current_setting('soldkicks.merch_sandbox_origin',true)
       and s.origin ~ '^https://soldkicks-[a-z0-9]{8,12}-extra-a4a9[.]vercel[.]app$')
     or not exists(select 1 from public.live_streams r
       join soldkicks_auction_multi_test.historical_seller_attestation h on h.profile_id=r.seller_id
       where r.id=current_setting('soldkicks.merch_sandbox_room',true)::uuid
        and r.status in ('preparing','live') and r.pinned_listing_id is null and r.moderation_ended_at is null)
  then raise exception 'Not the approved isolated Sandbox merch fixture'; end if;
end;
$install$;

create schema soldkicks_live_room_merch;
revoke all on schema soldkicks_live_room_merch from public,anon,authenticated,service_role;

create table soldkicks_live_room_merch.fixture_scope (
  room_id uuid primary key references public.live_streams(id),
  seller_id uuid not null references soldkicks_auction_multi_test.historical_seller_attestation(profile_id)
);
alter table soldkicks_live_room_merch.fixture_scope enable row level security;
revoke all on soldkicks_live_room_merch.fixture_scope from public,anon,authenticated,service_role;
insert into soldkicks_live_room_merch.fixture_scope(room_id,seller_id)
 select r.id,r.seller_id from public.live_streams r
 where r.id=current_setting('soldkicks.merch_sandbox_room',true)::uuid;

-- Request origin is attested by server-side Vercel system values before use.
-- Check the existing immutable auction Sandbox deployment binding each time.
create function public.soldkicks_live_room_merch_sandbox_attest(p_room uuid,p_origin text)
returns boolean language sql stable security definer set search_path='' as $$
  select to_regnamespace('soldkicks_auction_direct') is null
   and exists(select 1 from soldkicks_live_room_merch.fixture_scope f
     join public.live_streams r on r.id=f.room_id and r.seller_id=f.seller_id
     where f.room_id=p_room and r.status in ('preparing','live') and r.moderation_ended_at is null)
   and exists(select 1 from soldkicks_auction_multi_test.scope s where s.singleton and not s.livemode
     and s.database_ref='uorfkmptxsgwdkezacyc' and s.platform='acct_1UhOA1LgC2aFSiLC' and s.origin=p_origin);
$$;
revoke all on function public.soldkicks_live_room_merch_sandbox_attest(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_live_room_merch_sandbox_attest(uuid,text) to service_role;

create table soldkicks_live_room_merch.selections (
  room_id uuid primary key references public.live_streams(id) on delete cascade,
  queue_ids uuid[] not null default '{}' check(cardinality(queue_ids)<=12 and array_position(queue_ids,null) is null),
  buy_now_id uuid
);
alter table soldkicks_live_room_merch.selections enable row level security;
revoke all on soldkicks_live_room_merch.selections from public,anon,authenticated,service_role;

create function soldkicks_live_room_merch.eligible(p_listing public.sneaker_listings,p_kind text)
returns boolean language sql stable set search_path='' as $$
  select coalesce(p_listing.product_category='sneakers'
    and not p_listing.is_official and not p_listing.is_dropship
    and p_listing.listing_group_id is null and p_listing.stream_id is null
    and cardinality(p_listing.photo_urls) > 0
    and public.marketplace_listing_allows_new_trade(p_listing.id,null)
    and (
      p_kind='queue' and p_listing.listing_type='live_auction' and p_listing.status='queued'
        and p_listing.high_bidder_id is null
      or p_kind='buy_now' and p_listing.listing_type='buy_now' and p_listing.status='active'
        and not p_listing.live_auto_payment and p_listing.ends_at is null
    )
    and not exists(select 1 from soldkicks_auction_multi_test.due_rounds r where r.listing_id=p_listing.id and r.state in ('open','claimed'))
    and not exists(select 1 from soldkicks_auction_multi_test.host_preparations p
      where p.listing_id=p_listing.id and p.state='preparing' and p.prepare_until>statement_timestamp())
    and not exists(select 1 from soldkicks_auction_multi_test.live_bid_holds h where h.listing_id=p_listing.id and h.released_at is null)
    and not exists(select 1 from soldkicks_auction_multi_test.orders o where o.listing_id=p_listing.id)
    and not exists(select 1 from public.orders o where o.listing_id=p_listing.id and o.status='pending'),false);
$$;
revoke all on function soldkicks_live_room_merch.eligible(public.sneaker_listings,text) from public,anon,authenticated,service_role;

create function soldkicks_live_room_merch.card(p_item public.sneaker_listings)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('id',p_item.id,'brand',left(p_item.brand,100),'model',left(p_item.model_name,160),
    'size',p_item.us_size,'sizeSystem',p_item.size_system,'sizing',p_item.footwear_sizing,
    'condition',p_item.condition,'retailCents',p_item.retail_price_cents,
    'priceCents',p_item.price_cents,'photo',p_item.photo_urls[1]);
$$;
revoke all on function soldkicks_live_room_merch.card(public.sneaker_listings) from public,anon,authenticated,service_role;

-- This server-only function is the only data path for guests. Fields are an
-- explicit public projection; private queue candidates never enter its result.
create function public.soldkicks_live_room_merch_read(p_room uuid,p_host uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'presentationOnly',true,
    'queue',coalesce((select jsonb_agg(soldkicks_live_room_merch.card(q) order by i.position)
      from unnest(s.queue_ids) with ordinality i(id,position)
      join public.sneaker_listings q on q.id=i.id and q.seller_id=r.seller_id
      where soldkicks_live_room_merch.eligible(q,'queue')),'[]'::jsonb),
    'buyNow',(select soldkicks_live_room_merch.card(b)
      from public.sneaker_listings b where b.id=s.buy_now_id and b.seller_id=r.seller_id
        and soldkicks_live_room_merch.eligible(b,'buy_now')),
    'queueOptions',case when p_host=r.seller_id then (select coalesce(jsonb_agg(o.card),'[]'::jsonb) from
      (select soldkicks_live_room_merch.card(q) as card from public.sneaker_listings q where q.seller_id=r.seller_id
       and q.listing_type='live_auction' and q.status='queued' and soldkicks_live_room_merch.eligible(q,'queue')
       order by q.created_at desc,q.id limit 60) o) end,
    'buyNowOptions',case when p_host=r.seller_id then (select coalesce(jsonb_agg(o.card),'[]'::jsonb) from
      (select soldkicks_live_room_merch.card(b) as card from public.sneaker_listings b where b.seller_id=r.seller_id
       and b.listing_type='buy_now' and b.status='active' and soldkicks_live_room_merch.eligible(b,'buy_now')
       order by b.created_at desc,b.id limit 60) o) end
  )
  from public.live_streams r join soldkicks_live_room_merch.fixture_scope f on f.room_id=r.id and f.seller_id=r.seller_id
   left join soldkicks_live_room_merch.selections s on s.room_id=r.id
  where r.id=p_room and to_regnamespace('soldkicks_auction_direct') is null and r.moderation_ended_at is null and not public.marketplace_account_is_banned(r.seller_id)
    and (r.status='live' or (r.status='preparing' and p_host=r.seller_id));
$$;
revoke all on function public.soldkicks_live_room_merch_read(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_live_room_merch_read(uuid,uuid) to service_role;

-- Edit the separate display pin only. It is not a reservation and cannot
-- relabel/repin the auction lot. Checkout still uses its own listing row lock.
create function public.soldkicks_live_room_merch_write(p_room uuid,p_host uuid,p_action text,p_ids uuid[])
returns boolean language plpgsql security definer set search_path='' as $$
declare r public.live_streams; q public.sneaker_listings; requested uuid; kind text;
begin
  if p_host is null or p_ids is null or p_action is null or p_action not in ('queue','buy_now')
    or array_position(p_ids,null) is not null or cardinality(p_ids)>(case when p_action='queue' then 12 else 1 end)
    or cardinality(p_ids)<>(select count(distinct id) from unnest(p_ids) id) then return false; end if;
  if to_regnamespace('soldkicks_auction_direct') is not null or not exists(
    select 1 from soldkicks_live_room_merch.fixture_scope f where f.room_id=p_room and f.seller_id=p_host
  ) then return false; end if;
  select * into r from public.live_streams where id=p_room and seller_id=p_host for update;
  if not found or r.status not in ('live','preparing') or r.moderation_ended_at is not null
    or public.marketplace_account_is_banned(r.seller_id) then return false; end if;
  kind:=p_action;
  for requested in select id from unnest(p_ids) id order by id loop
    select * into q from public.sneaker_listings where id=requested and seller_id=p_host for share;
    if not found or not soldkicks_live_room_merch.eligible(q,kind) then return false; end if;
  end loop;
  insert into soldkicks_live_room_merch.selections(room_id) values(p_room) on conflict do nothing;
  if p_action='queue' then
    update soldkicks_live_room_merch.selections set queue_ids=p_ids where room_id=p_room;
  else
    update soldkicks_live_room_merch.selections set buy_now_id=p_ids[1] where room_id=p_room;
  end if;
  return true;
end;
$$;
revoke all on function public.soldkicks_live_room_merch_write(uuid,uuid,text,uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_live_room_merch_write(uuid,uuid,text,uuid[]) to service_role;
notify pgrst,'reload schema';
commit;
