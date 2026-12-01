begin;
create table public.marketplace_profiles (
  id uuid primary key references auth.users on delete cascade,
  username text not null unique,
  has_payment_method boolean not null default false,
  stripe_customer_id text unique,
  stripe_account_id text unique,
  seller_verified boolean not null default false
);
create function public.create_profile() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.marketplace_profiles (id, username) values (new.id, 'kicks_' || replace(new.id::text,'-',''));
  return new;
end $$;
revoke execute on function public.create_profile() from public;
create trigger soldkicks_profile after insert on auth.users for each row execute function public.create_profile();
insert into public.marketplace_profiles (id, username) select id, 'kicks_' || replace(id::text,'-','') from auth.users on conflict do nothing;

create function public.my_marketplace_profile() returns table (username text, has_payment_method boolean, seller_verified boolean)
language sql stable security definer set search_path = '' as $$
  select p.username, p.has_payment_method, p.seller_verified
  from public.marketplace_profiles as p
  where p.id = (select auth.uid())
$$;
revoke all on function public.my_marketplace_profile() from public, anon;
grant execute on function public.my_marketplace_profile() to authenticated;

create table public.live_streams (
  id uuid primary key default gen_random_uuid(), seller_id uuid not null references public.marketplace_profiles,
  title text not null check (char_length(trim(title)) between 1 and 100),
  status text not null default 'preparing' check (status in ('preparing','live','ended')),
  pinned_listing_id uuid, created_at timestamptz not null default now()
);
create unique index one_open_stream on public.live_streams(seller_id) where status <> 'ended';
create table public.sneaker_listings (
  id uuid primary key default gen_random_uuid(), seller_id uuid not null references public.marketplace_profiles,
  brand text not null check (char_length(trim(brand)) between 1 and 64 and brand !~ '[[:cntrl:]]'),
  model_name text not null default 'Sneaker' check (char_length(trim(model_name)) between 1 and 100),
  style_code_sku text not null default '' check (style_code_sku = '' or style_code_sku ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$'),
  size_system text not null default 'US' check (size_system in ('US','EU')),
  main_color text check (main_color in ('Black','White','Gray','Brown','Beige','Red','Orange','Yellow','Green','Blue','Purple','Pink','Metallic','Multicolor','Other')),
  us_size numeric(4,1) not null constraint sneaker_listings_us_size_check check (
    (size_system = 'US' and (
      (main_color is null and us_size between 0.5 and 30)
      or (us_size between 4 and 16 and mod(us_size, 0.5) = 0)
    ))
    or (size_system = 'EU' and us_size between 36 and 51 and mod(us_size, 0.5) = 0)
  ),
  condition text not null default 'Not specified' check (condition in ('Not specified','Deadstock','VNDS','Pre-Owned')),
  box_status text not null default 'Not specified' check (box_status in ('Not specified','OG All','Replacement Box','No Box')),
  photo_urls text[] not null check (cardinality(photo_urls) between 1 and 8 and array_position(photo_urls,null) is null),
  listing_type text not null check (listing_type in ('buy_now','timed_auction','live_auction')),
  stream_id uuid references public.live_streams, ends_at timestamptz,
  price_cents integer not null check (price_cents between 500 and 1000000),
  buy_now_cents integer check (buy_now_cents between 500 and 1000000),
  high_bid_cents integer, high_bidder_id uuid references public.marketplace_profiles,
  status text not null check (status in ('queued','active','sold')),
  created_at timestamptz not null default now()
);
alter table public.live_streams add foreign key (pinned_listing_id) references public.sneaker_listings;
create index listing_feed on public.sneaker_listings(status, created_at desc);
create table public.bids (
  id bigint generated always as identity primary key,
  listing_id uuid not null references public.sneaker_listings,
  bidder_id uuid not null references public.marketplace_profiles, amount_cents integer not null check (amount_cents > 0),
  created_at timestamptz not null default now()
);
create index bids_listing on public.bids(listing_id, id desc);
create table public.live_chat (
  id bigint generated always as identity primary key, stream_id uuid not null references public.live_streams,
  author_id uuid not null references public.marketplace_profiles, body text not null check (char_length(trim(body)) between 1 and 300),
  created_at timestamptz not null default now()
);
create index chat_room on public.live_chat(stream_id,id desc);
create index chat_rate_limit on public.live_chat(author_id,created_at desc);
create function public.limit_chat_rate() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.author_id::text,0));
  if exists(select 1 from public.live_chat where author_id=new.author_id and created_at>clock_timestamp()-interval '1 second') then
    raise exception 'Wait a moment before sending another message';
  end if;
  return new;
end $$;
revoke execute on function public.limit_chat_rate() from public;
create trigger soldkicks_chat_rate before insert on public.live_chat for each row execute function public.limit_chat_rate();
create table public.releases (
  id uuid primary key default gen_random_uuid(), brand text not null, model_name text not null,
  style_code_sku text not null unique, release_date date not null, source_url text check(source_url like 'https://%')
);
create table public.orders (
  id uuid primary key default gen_random_uuid(), listing_id uuid not null references public.sneaker_listings,
  buyer_id uuid not null references public.marketplace_profiles, seller_id uuid not null references public.marketplace_profiles,
  amount_cents integer not null check(amount_cents > 0), fee_cents integer not null,
  stripe_account_id text not null, checkout_expires_at timestamptz not null,
  stripe_session_id text unique, status text not null default 'pending' check (status in ('pending','paid','expired')),
  shipping jsonb, created_at timestamptz not null default now()
);
create unique index one_order on public.orders(listing_id) where status in ('pending','paid');
alter table public.marketplace_profiles enable row level security;
alter table public.live_streams enable row level security;
alter table public.sneaker_listings enable row level security;
alter table public.bids enable row level security;
alter table public.live_chat enable row level security;
alter table public.releases enable row level security;
alter table public.orders enable row level security;
revoke all on public.marketplace_profiles, public.live_streams, public.sneaker_listings, public.bids, public.live_chat, public.releases, public.orders from anon, authenticated;
grant select(id, username) on public.marketplace_profiles to anon, authenticated;
grant select on public.live_streams, public.sneaker_listings, public.bids, public.live_chat, public.releases to anon, authenticated;
grant select on public.orders to authenticated;
grant insert(stream_id,author_id,body) on public.live_chat to authenticated;
grant usage on sequence public.live_chat_id_seq to authenticated;
grant all on public.marketplace_profiles, public.live_streams, public.sneaker_listings, public.bids, public.live_chat, public.releases, public.orders to service_role;
grant usage on sequence public.bids_id_seq, public.live_chat_id_seq to service_role;
create policy profile_names on public.marketplace_profiles for select using (true);
create policy stream_read on public.live_streams for select using (status <> 'preparing' or seller_id = auth.uid());
create policy listings_read on public.sneaker_listings for select using (status <> 'queued' or seller_id = auth.uid());
create policy bids_read on public.bids for select using (exists(select 1 from public.sneaker_listings s where s.id=listing_id));
create policy chat_read on public.live_chat for select using (exists(select 1 from public.live_streams s where s.id=stream_id));
create policy chat_send on public.live_chat for insert to authenticated with check (author_id=auth.uid() and exists(select 1 from public.live_streams s where s.id=stream_id and s.status='live'));
create policy releases_read on public.releases for select using (true);
create policy orders_read on public.orders for select using (buyer_id=auth.uid() or seller_id=auth.uid());
alter publication supabase_realtime add table public.sneaker_listings, public.bids, public.live_chat, public.live_streams;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('sneaker-photos','sneaker-photos',true,8388608,array['image/jpeg','image/png','image/webp']);
create policy sneaker_upload on storage.objects for insert to authenticated with check(
  bucket_id='sneaker-photos' and (storage.foldername(name))[1]=auth.uid()::text
);

create function public.place_bid(p_user uuid, p_listing uuid, p_room uuid) returns public.bids
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; placed public.bids; moment timestamptz; amount integer; room public.live_streams;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  moment := clock_timestamp();
  if item.id is null or item.status <> 'active' or item.listing_type='buy_now'
     or item.ends_at is null or item.ends_at <= moment then raise exception 'Auction is closed'; end if;
  if item.listing_type='live_auction' then
    if room.id is null or room.id is distinct from item.stream_id or room.seller_id is distinct from item.seller_id
       or room.status <> 'live' or room.pinned_listing_id is distinct from item.id then
      raise exception 'This sneaker is only available in its live room';
    end if;
  end if;
  if item.seller_id=p_user or item.high_bidder_id=p_user then raise exception 'You cannot place this bid'; end if;
  if not exists(select 1 from public.marketplace_profiles where id=p_user and has_payment_method) then raise exception 'Save a card in your profile before bidding'; end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status='pending') then raise exception 'Checkout is in progress'; end if;
  amount := coalesce(item.high_bid_cents+500,item.price_cents);
  if amount > 1000000 then raise exception 'Maximum bid reached'; end if;
  insert into public.bids(listing_id,bidder_id,amount_cents) values(p_listing,p_user,amount) returning * into placed;
  update public.sneaker_listings set high_bid_cents=amount, high_bidder_id=p_user,
    ends_at=case when ends_at-moment < interval '10 seconds' then moment+interval '15 seconds' else ends_at end
    where id=p_listing;
  return placed;
end $$;
create function public.reserve_checkout(p_user uuid, p_listing uuid, p_room uuid) returns public.orders
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; purchase public.orders; seller public.marketplace_profiles; amount integer; room public.live_streams; moment timestamptz;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or item.status <> 'active' or item.seller_id=p_user then raise exception 'Listing is unavailable'; end if;
  select * into purchase from public.orders where listing_id=p_listing and status='pending';
  if purchase.id is not null then
    if purchase.buyer_id <> p_user then raise exception 'Another checkout is in progress'; end if;
    return purchase;
  end if;
  moment := clock_timestamp();
  -- A winning bid was placed while the room was live and can be settled after it ends.
  if item.listing_type='live_auction' and (item.ends_at is null or item.ends_at > moment) then
    if room.id is null or room.id is distinct from item.stream_id or room.seller_id is distinct from item.seller_id
       or room.status <> 'live' or room.pinned_listing_id is distinct from item.id then
      raise exception 'This sneaker is only available in its live room';
    end if;
  end if;
  if item.listing_type='buy_now' then amount:=item.price_cents;
  elsif item.ends_at <= moment then
    if item.high_bidder_id is distinct from p_user then raise exception 'Checkout is reserved for the auction winner'; end if;
    amount:=item.high_bid_cents;
  elsif item.high_bidder_id is null then amount:=item.buy_now_cents;
  end if;
  if amount is null then raise exception 'Buy Now is unavailable'; end if;
  select * into seller from public.marketplace_profiles where id=item.seller_id;
  if not seller.seller_verified then raise exception 'Seller cannot accept payments'; end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at)
  values(p_listing,p_user,item.seller_id,amount,round(amount*0.07),seller.stripe_account_id,clock_timestamp()+interval '45 minutes')
  returning * into purchase;
  return purchase;
end $$;
-- Keep the previous deployment compatible during rollout or a Vercel rollback.
-- Its service-only RPC callers receive the same live/pinned eligibility checks.
create or replace function public.place_bid(p_user uuid, p_listing uuid) returns public.bids
language sql security invoker set search_path = '' as $$
  select * from public.place_bid(p_user,p_listing,(select stream_id from public.sneaker_listings where id=p_listing));
$$;
create or replace function public.reserve_checkout(p_user uuid, p_listing uuid) returns public.orders
language sql security invoker set search_path = '' as $$
  select * from public.reserve_checkout(p_user,p_listing,(select stream_id from public.sneaker_listings where id=p_listing));
$$;
revoke execute on function public.place_bid(uuid,uuid,uuid),public.reserve_checkout(uuid,uuid,uuid),
  public.place_bid(uuid,uuid),public.reserve_checkout(uuid,uuid) from public,anon,authenticated;
grant execute on function public.place_bid(uuid,uuid,uuid),public.reserve_checkout(uuid,uuid,uuid),
  public.place_bid(uuid,uuid),public.reserve_checkout(uuid,uuid) to service_role;

create function public.complete_checkout(p_order uuid,p_session text,p_amount integer,p_shipping jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare listing uuid;
begin
  update public.orders set status='paid',stripe_session_id=p_session,shipping=p_shipping
  where id=p_order and amount_cents=p_amount and (stripe_session_id is null or stripe_session_id=p_session)
    and status in ('pending','paid') returning listing_id into listing;
  if listing is null then raise exception 'Order mismatch'; end if;
  update public.sneaker_listings set status='sold' where id=listing;
end $$;
revoke execute on function public.place_bid(uuid,uuid),public.reserve_checkout(uuid,uuid),public.complete_checkout(uuid,text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.place_bid(uuid,uuid),public.reserve_checkout(uuid,uuid),public.complete_checkout(uuid,text,integer,jsonb) to service_role;
create function public.pin_listing(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer) returns void
language plpgsql security invoker set search_path = '' as $$
declare room public.live_streams; item public.sneaker_listings;
begin
  select * into room from public.live_streams where id=p_room and seller_id=p_seller and status='live' for update;
  if room.id is null then raise exception 'Start broadcasting before pinning'; end if;
  select * into item from public.sneaker_listings where id=room.pinned_listing_id for update;
  if item.listing_type='live_auction' and item.status='active' and item.ends_at>clock_timestamp() then
    raise exception 'Wait for the pinned auction to finish';
  end if;
  select * into item from public.sneaker_listings where id=p_listing and seller_id=p_seller for update;
  if item.id is null then raise exception 'Choose a listing you own'; end if;
  if item.status='queued' and item.listing_type='live_auction' and p_seconds in (15,30,60) then
    update public.sneaker_listings set status='active',stream_id=p_room,ends_at=clock_timestamp()+make_interval(secs=>p_seconds) where id=item.id;
  elsif item.status <> 'active' or item.listing_type <> 'buy_now' then raise exception 'Choose an available fixed-price pair or a queued live auction';
  end if;
  update public.live_streams set pinned_listing_id=item.id where id=p_room;
end $$;
revoke execute on function public.pin_listing(uuid,uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.pin_listing(uuid,uuid,uuid,integer) to service_role;
commit;

create table public.refund_reviewers (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table public.order_messages (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  author_id uuid not null references auth.users(id),
  body text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index order_messages_thread on public.order_messages(order_id, created_at);
create table public.refund_cases (
  order_id uuid primary key references public.orders(id),
  reason text not null check (reason in ('Never arrived','Arrived damaged','Suspected counterfeit','Materially different from listing')),
  details text not null check (length(trim(details)) between 1 and 2000),
  status text not null default 'Submitted' check (status in ('Submitted','Declined','Processing','Refunded','Needs attention')),
  decision_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  refund_id text unique,
  created_at timestamptz not null default now()
);
alter table public.refund_reviewers enable row level security;
alter table public.order_messages enable row level security;
alter table public.refund_cases enable row level security;
revoke all on public.refund_reviewers, public.order_messages, public.refund_cases from public, anon, authenticated;
grant all on public.refund_reviewers, public.order_messages, public.refund_cases to service_role;
grant select on public.refund_reviewers, public.order_messages, public.refund_cases to authenticated;
grant insert(order_id,author_id,body) on public.order_messages to authenticated;
grant insert(order_id,reason,details) on public.refund_cases to authenticated;
create policy own_reviewer_record on public.refund_reviewers for select to authenticated using (user_id = (select auth.uid()));
create policy participant_messages on public.order_messages for select to authenticated using (
 exists (select 1 from public.orders o where o.id=order_id and o.status='paid' and (select auth.uid()) in (o.buyer_id,o.seller_id))
);
create policy participant_message_insert on public.order_messages for insert to authenticated with check (
 author_id=(select auth.uid()) and exists (select 1 from public.orders o where o.id=order_id and o.status='paid' and (select auth.uid()) in (o.buyer_id,o.seller_id))
);
create policy buyer_claim_insert on public.refund_cases for insert to authenticated with check (
 exists (select 1 from public.orders o where o.id=order_id and o.status='paid' and o.buyer_id=(select auth.uid()))
);
create policy buyer_or_staff_case_read on public.refund_cases for select to authenticated using (
 exists (select 1 from public.orders o where o.id=order_id and o.buyer_id=(select auth.uid()))
 or exists(select 1 from public.refund_reviewers where user_id=(select auth.uid()))
);

create table public.seller_reviews (
  order_id uuid primary key references public.orders(id),
  seller_id uuid not null references public.marketplace_profiles(id),
  rating smallint not null check (rating between 1 and 5),
  body text not null check (length(trim(body)) between 1 and 1200),
  test_purchase boolean not null,
  created_at timestamptz not null default now()
);
create index seller_reviews_by_seller on public.seller_reviews(seller_id,created_at desc);
alter table public.seller_reviews enable row level security;
revoke all on public.seller_reviews from public, anon, authenticated;
grant select(seller_id,rating,body,test_purchase,created_at) on public.seller_reviews to anon, authenticated;
create policy public_review_read on public.seller_reviews for select using (true);
create function public.submit_seller_review(p_order uuid,p_rating integer,p_body text)
returns void language plpgsql security definer set search_path='' as $$
declare purchase public.orders;
begin
  select * into purchase from public.orders where id=p_order and status='paid'
    and buyer_id=auth.uid() and seller_id<>buyer_id;
  if not found then raise exception 'A paid purchase from this seller is required'; end if;
  insert into public.seller_reviews(order_id,seller_id,rating,body,test_purchase)
    values(purchase.id,purchase.seller_id,p_rating,trim(p_body),coalesce(left(purchase.stripe_session_id,8) <> 'cs_live_',true));
end $$;
revoke all on function public.submit_seller_review(uuid,integer,text) from public, anon;
grant execute on function public.submit_seller_review(uuid,integer,text) to authenticated;
create function public.order_review_exists(p_order uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.seller_reviews r join public.orders o on o.id=r.order_id
 where o.id=p_order and o.buyer_id=auth.uid())
$$;
revoke all on function public.order_review_exists(uuid) from public, anon;
grant execute on function public.order_review_exists(uuid) to authenticated;

create unique index marketplace_username_case_insensitive on public.marketplace_profiles(lower(username));
create function public.change_my_username(p_name text) returns void
language plpgsql security definer set search_path='' as $$
declare chosen text := trim(p_name);
begin
  if chosen is null or chosen collate "C" !~ '^[A-Za-z0-9_]{3,24}$' then
    raise exception using errcode='22023',message='Invalid username';
  end if;
  update public.marketplace_profiles set username=chosen where id=auth.uid();
  if not found then raise exception 'Sign in to change your username'; end if;
end $$;
revoke all on function public.change_my_username(text) from public,anon;
grant execute on function public.change_my_username(text) to authenticated;
begin;

alter table public.sneaker_listings
  add column description text check (char_length(description) <= 2000),
  drop constraint sneaker_listings_us_size_check,
  add constraint sneaker_listings_us_size_check check (
    (size_system = 'US' and us_size between 0.5 and 30)
    or (size_system = 'EU' and us_size between 36 and 51 and mod(us_size, 0.5) = 0)
  );
alter table public.marketplace_profiles
  add column bio text check (char_length(bio) <= 500);
create index sneaker_listings_by_seller on public.sneaker_listings (seller_id, created_at desc, id);

grant select (bio) on public.marketplace_profiles to anon, authenticated;
grant update (bio) on public.marketplace_profiles to authenticated;
create policy profile_bio_update on public.marketplace_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

grant update (brand, main_color, size_system, us_size, condition, box_status, listing_type, price_cents, description),
  delete on public.sneaker_listings to authenticated;
create policy listings_owner_update on public.sneaker_listings for update to authenticated
  using (seller_id = (select auth.uid())) with check (seller_id = (select auth.uid()));
create policy listings_owner_delete on public.sneaker_listings for delete to authenticated
  using (seller_id = (select auth.uid()));

-- Preserve order, review and refund records when a seller removes the listing.
alter table public.orders
  alter column listing_id drop not null,
  drop constraint orders_listing_id_fkey,
  add constraint orders_listing_id_fkey foreign key (listing_id) references public.sneaker_listings on delete set null;
alter table public.bids
  drop constraint bids_listing_id_fkey,
  add constraint bids_listing_id_fkey foreign key (listing_id) references public.sneaker_listings on delete cascade;
alter table public.live_streams
  drop constraint live_streams_pinned_listing_id_fkey,
  add constraint live_streams_pinned_listing_id_fkey foreign key (pinned_listing_id) references public.sneaker_listings on delete set null;
create index orders_listing_history on public.orders (listing_id);
create index live_streams_pinned_listing on public.live_streams (pinned_listing_id);

create function public.guard_seller_listing_change() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists(select 1 from public.orders where listing_id=old.id and status='pending') then
    raise exception 'This listing has a checkout in progress';
  end if;
  if old.status <> 'sold' and old.high_bidder_id is not null then
    raise exception 'This listing has an unsettled bid';
  end if;
  if exists(select 1 from public.live_streams where pinned_listing_id=old.id and status='live') then
    raise exception 'Unpin this listing or end the live room before changing it';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  -- Older US listings can keep their original size when other details change.
  if (new.size_system,new.us_size) is distinct from (old.size_system,old.us_size)
    and new.size_system = 'US' and (new.us_size not between 4 and 16 or mod(new.us_size,0.5) <> 0) then
    raise exception using errcode='23514', message='Choose a US size from 4 to 16 in half sizes';
  end if;
  if new.listing_type is distinct from old.listing_type then
    if new.listing_type not in ('buy_now','live_auction') then
      raise exception 'Choose fixed price or queue for live';
    end if;
    if old.status <> 'sold' then
      new.status := case when new.listing_type='live_auction' then 'queued' else 'active' end;
      new.ends_at := null;
      new.stream_id := null;
      new.buy_now_cents := null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.guard_seller_listing_change() from public, anon, authenticated;
create trigger guard_seller_listing_change before update or delete on public.sneaker_listings
  for each row when (current_user = 'authenticated')
  execute function public.guard_seller_listing_change();

-- Stripe can retry a completion after the seller has deleted the sold listing.
create or replace function public.complete_checkout(p_order uuid,p_session text,p_amount integer,p_shipping jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare listing uuid;
begin
  update public.orders set status='paid',stripe_session_id=p_session,shipping=p_shipping
  where id=p_order and amount_cents=p_amount and (stripe_session_id is null or stripe_session_id=p_session)
    and status in ('pending','paid') returning listing_id into listing;
  if not found then raise exception 'Order mismatch'; end if;
  update public.sneaker_listings set status='sold' where id=listing;
end $$;

create function public.seller_rating_summary(p_seller uuid)
returns table (rating numeric, review_count bigint)
language sql stable security invoker set search_path = '' as $$
  select round(avg(r.rating),1), count(r.rating)
  from public.seller_reviews r where r.seller_id=p_seller;
$$;
revoke execute on function public.seller_rating_summary(uuid) from public;
grant execute on function public.seller_rating_summary(uuid) to anon, authenticated;

commit;

begin;

drop policy listings_read on public.sneaker_listings;
create policy listings_read on public.sneaker_listings for select using (
  seller_id = (select auth.uid())
  or (listing_type <> 'live_auction' and status <> 'queued')
  or (listing_type = 'live_auction' and status <> 'queued' and (
    high_bidder_id = (select auth.uid())
    or exists (
      select 1 from public.live_streams room
      where room.id = stream_id and room.status = 'live' and room.pinned_listing_id = sneaker_listings.id
    )
  ))
);

-- Keep the award separate from payment. The closed listing holds the winning bid
-- until checkout completes, when the existing Stripe webhook marks it sold.
create function public.end_flash_bid(p_room uuid,p_seller uuid,p_listing uuid) returns integer
language plpgsql security invoker set search_path = '' as $$
declare room public.live_streams; item public.sneaker_listings;
begin
  select * into room from public.live_streams
    where id=p_room and seller_id=p_seller and status='live' for update;
  if room.id is null or room.pinned_listing_id is distinct from p_listing then
    raise exception 'This sneaker is no longer pinned in your live room';
  end if;
  select * into item from public.sneaker_listings
    where id=p_listing and seller_id=p_seller and stream_id=p_room and listing_type='live_auction' for update;
  if item.id is null or item.status not in ('active','sold') then
    raise exception 'There is no flash bid to end';
  end if;
  if item.status='active' and item.high_bidder_id is null and not exists (
    select 1 from public.orders where listing_id=item.id and status='pending'
  ) then
    update public.live_streams set pinned_listing_id=null where id=p_room;
    update public.sneaker_listings set status='queued',stream_id=null,ends_at=null where id=item.id;
  elsif item.status='active' then
    update public.sneaker_listings set ends_at=least(ends_at,clock_timestamp()) where id=item.id;
  end if;
  return item.high_bid_cents;
end $$;

create function public.start_flash_bid(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer) returns void
language plpgsql security invoker set search_path = '' as $$
declare room public.live_streams; pinned public.sneaker_listings; item public.sneaker_listings;
begin
  if (p_seconds is not null and p_seconds not in (15,30,60))
     or p_price_cents is null or p_price_cents not between 500 and 1000000 then
    raise exception 'Choose a flash bid duration and a starting price between $5 and $10,000';
  end if;
  select * into room from public.live_streams where id=p_room and seller_id=p_seller and status='live' for update;
  if room.id is null then raise exception 'Start broadcasting before pinning'; end if;
  select * into pinned from public.sneaker_listings where id=room.pinned_listing_id for update;
  if pinned.listing_type='live_auction' and pinned.status='active' then
    if pinned.ends_at is null or pinned.ends_at>clock_timestamp() then
      raise exception 'End the current flash bid before starting the next one';
    end if;
    if pinned.high_bidder_id is null then
      perform public.end_flash_bid(p_room,p_seller,pinned.id);
    end if;
  end if;
  select * into item from public.sneaker_listings
    where id=p_listing and seller_id=p_seller and listing_type='live_auction' and status='queued' for update;
  if item.id is null then raise exception 'Choose a sneaker from your live queue'; end if;
  update public.sneaker_listings set status='active',stream_id=p_room,price_cents=p_price_cents,buy_now_cents=null,
    ends_at=case when p_seconds is not null then clock_timestamp()+make_interval(secs=>p_seconds) end
    where id=item.id;
  update public.live_streams set pinned_listing_id=item.id where id=p_room;
end $$;

create function public.finish_live_room(p_room uuid,p_seller uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare room public.live_streams;
begin
  select * into room from public.live_streams where id=p_room and seller_id=p_seller for update;
  if room.id is null then raise exception 'Room is unavailable'; end if;
  if room.status='ended' then return; end if;
  if room.status='live' and exists (
    select 1 from public.sneaker_listings where id=room.pinned_listing_id and listing_type='live_auction' and status='active'
  ) then
    perform public.end_flash_bid(p_room,p_seller,room.pinned_listing_id);
  end if;
  update public.live_streams set status='ended' where id=p_room;
end $$;

-- Keep the prior signature available during a migration-first rollout.
create or replace function public.pin_listing(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer) returns void
language sql security invoker set search_path = '' as $$
  select public.start_flash_bid(p_room,p_seller,p_listing,p_seconds,(
    select price_cents from public.sneaker_listings where id=p_listing and seller_id=p_seller
  ));
$$;

revoke execute on function public.end_flash_bid(uuid,uuid,uuid), public.start_flash_bid(uuid,uuid,uuid,integer,integer),
  public.finish_live_room(uuid,uuid) from public, anon, authenticated;
grant execute on function public.end_flash_bid(uuid,uuid,uuid), public.start_flash_bid(uuid,uuid,uuid,integer,integer),
  public.finish_live_room(uuid,uuid) to service_role;

create or replace function public.place_bid(p_user uuid, p_listing uuid, p_room uuid) returns public.bids
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; placed public.bids; moment timestamptz; amount integer; room public.live_streams;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  moment := clock_timestamp();
  if item.id is null or item.status <> 'active' or item.listing_type='buy_now'
     or (item.ends_at is null and item.listing_type<>'live_auction') or item.ends_at <= moment then raise exception 'Auction is closed'; end if;
  if item.listing_type='live_auction' then
    if room.id is null or room.id is distinct from item.stream_id or room.seller_id is distinct from item.seller_id
       or room.status <> 'live' or room.pinned_listing_id is distinct from item.id then
      raise exception 'This sneaker is only available in its live room';
    end if;
  end if;
  if item.seller_id=p_user or item.high_bidder_id=p_user then raise exception 'You cannot place this bid'; end if;
  if not exists(select 1 from public.marketplace_profiles where id=p_user and has_payment_method) then raise exception 'Save a card in your profile before bidding'; end if;
  if exists(select 1 from public.orders where listing_id=p_listing and status='pending') then raise exception 'Checkout is in progress'; end if;
  amount := coalesce(item.high_bid_cents+500,item.price_cents);
  if amount > 1000000 then raise exception 'Maximum bid reached'; end if;
  insert into public.bids(listing_id,bidder_id,amount_cents) values(p_listing,p_user,amount) returning * into placed;
  update public.sneaker_listings set high_bid_cents=amount, high_bidder_id=p_user,
    ends_at=case when item.listing_type='timed_auction' and ends_at-moment < interval '10 seconds' then moment+interval '15 seconds' else ends_at end
    where id=p_listing;
  return placed;
end $$;
create or replace function public.reserve_checkout(p_user uuid, p_listing uuid, p_room uuid) returns public.orders
language plpgsql security invoker set search_path = '' as $$
declare item public.sneaker_listings; purchase public.orders; seller public.marketplace_profiles; amount integer; room public.live_streams; moment timestamptz;
begin
  -- Lock room before listing, in the same order as pin_listing.
  if p_room is not null then
    select * into room from public.live_streams where id=p_room for share;
  end if;
  select * into item from public.sneaker_listings where id=p_listing for update;
  if item.id is null or item.status <> 'active' or item.seller_id=p_user then raise exception 'Listing is unavailable'; end if;
  select * into purchase from public.orders where listing_id=p_listing and status='pending';
  if purchase.id is not null then
    if purchase.buyer_id <> p_user then raise exception 'Another checkout is in progress'; end if;
    return purchase;
  end if;
  moment := clock_timestamp();
  -- A winning bid was placed while the room was live and can be settled after it ends.
  if item.listing_type='live_auction' and (item.ends_at is null or item.ends_at > moment) then
    if room.id is null or room.id is distinct from item.stream_id or room.seller_id is distinct from item.seller_id
       or room.status <> 'live' or room.pinned_listing_id is distinct from item.id then
      raise exception 'This sneaker is only available in its live room';
    end if;
  end if;
  if item.listing_type='buy_now' then amount:=item.price_cents;
  elsif item.ends_at <= moment then
    if item.high_bidder_id is distinct from p_user then raise exception 'Checkout is reserved for the auction winner'; end if;
    amount:=item.high_bid_cents;
  elsif item.listing_type='timed_auction' and item.high_bidder_id is null then amount:=item.buy_now_cents;
  end if;
  if amount is null then raise exception 'Buy Now is unavailable'; end if;
  select * into seller from public.marketplace_profiles where id=item.seller_id;
  if not seller.seller_verified then raise exception 'Seller cannot accept payments'; end if;
  insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at)
  values(p_listing,p_user,item.seller_id,amount,round(amount*0.07),seller.stripe_account_id,clock_timestamp()+interval '45 minutes')
  returning * into purchase;
  return purchase;
end $$;

commit;

create table public.hidden_library_photos (
  seller_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  path text not null check (split_part(path, '/', 1) = seller_id::text),
  primary key (seller_id, path)
);

alter table public.hidden_library_photos enable row level security;
revoke all on public.hidden_library_photos from public, anon, authenticated;
grant select, insert on public.hidden_library_photos to service_role;

-- Hide from the library while preserving queued listings and historical image URLs.
create function public.hide_library_photo(seller uuid, photo_path text, photo_url text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.sneaker_listings listing
    where listing.seller_id = seller
      and listing.photo_urls @> array[photo_url]
      and (
        listing.status = 'active'
        or exists (
          select 1 from public.orders purchase
          where purchase.listing_id = listing.id and purchase.status = 'paid'
        )
      )
  ) then
    return false;
  end if;

  insert into public.hidden_library_photos (seller_id, path)
  values (seller, photo_path)
  on conflict (seller_id, path) do nothing;
  return true;
end;
$$;

revoke all on function public.hide_library_photo(uuid, text, text) from public, anon, authenticated;
grant execute on function public.hide_library_photo(uuid, text, text) to service_role;
