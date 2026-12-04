begin;
set local lock_timeout='5s';

-- No relation to order conversations or broadcast chat. Only narrow
-- authenticated routines can access these records, never a public REST table.
create schema soldkicks_bid_inquiries_private;
revoke all on schema soldkicks_bid_inquiries_private from public,anon,authenticated,service_role;

create table soldkicks_bid_inquiries_private.threads (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.sneaker_listings(id) on delete cascade,
  buyer_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  seller_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  bumped_at timestamptz not null default clock_timestamp(),
  unique(listing_id,buyer_id),
  check(buyer_id<>seller_id)
);
create index bid_inquiry_seller_inbox
  on soldkicks_bid_inquiries_private.threads(listing_id,seller_id,bumped_at desc,id desc);

create table soldkicks_bid_inquiries_private.messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references soldkicks_bid_inquiries_private.threads(id) on delete cascade,
  author_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  body text not null check(char_length(body) between 1 and 500),
  sent_at timestamptz not null
);
create index bid_inquiry_thread_history
  on soldkicks_bid_inquiries_private.messages(thread_id,sent_at desc,id desc);
create index bid_inquiry_sender_rate
  on soldkicks_bid_inquiries_private.messages(author_id,sent_at desc);

alter table soldkicks_bid_inquiries_private.threads enable row level security;
alter table soldkicks_bid_inquiries_private.messages enable row level security;
revoke all on all tables in schema soldkicks_bid_inquiries_private from public,anon,authenticated,service_role;

create function public.list_storefront_bid_inquiries(p_listing uuid,p_skip integer default 0)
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

create function public.read_storefront_bid_inquiry(p_listing uuid,p_thread uuid,p_skip integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); response jsonb;
begin
  if actor is null then raise exception using errcode='PT401',message='Log in to continue.'; end if;
  if not exists (
    select 1 from soldkicks_bid_inquiries_private.threads t
    where t.id=p_thread and t.listing_id=p_listing and (t.buyer_id=actor or t.seller_id=actor)
  ) then raise exception using errcode='PT404',message='Inquiry unavailable.'; end if;

  with page as materialized (
    select m.id,m.author_id,m.body,m.sent_at from soldkicks_bid_inquiries_private.messages m
    where m.thread_id=p_thread order by m.sent_at desc,m.id desc
    limit 51 offset least(10000,greatest(0,coalesce(p_skip,0)))
  )
  select jsonb_build_object(
    'messages',coalesce((
      select jsonb_agg(jsonb_build_object('id',x.id,'mine',x.author_id=actor,'body',x.body,'sentAt',x.sent_at)
                        order by x.sent_at,x.id)
      from (select * from page order by sent_at desc,id desc limit 50) x
    ),'[]'::jsonb),
    'hasMore',(select count(*)>50 from page)
  ) into response;
  return response;
end $$;

create function public.send_storefront_bid_inquiry(p_listing uuid,p_thread uuid,p_body text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  item record;
  thread uuid;
  note text:=btrim(p_body,E' \t\r\n');
  clock_now timestamptz;
begin
  if actor is null then raise exception using errcode='PT401',message='Log in to continue.'; end if;
  if note is null or char_length(note) not between 1 and 500
    or translate(note,E'\t\r\n','') ~ '[[:cntrl:]]'
  then raise exception using errcode='PT400',message='Write a message of 1 to 500 characters.'; end if;

  -- The seller's settings and End Now both update this same row. Even a stale
  -- page cannot send after the off/close change commits.
  select l.id,l.seller_id,l.storefront_starts_at,l.ends_at,l.storefront_bid_messages_enabled into item
  from public.sneaker_listings l
  where l.id=p_listing and l.storefront_starts_at is not null and l.listing_type='timed_auction'
    and not l.is_official and l.status='active'
  for share;
  if not found then raise exception using errcode='PT404',message='Inquiry unavailable.'; end if;

  -- One transaction per sender prevents parallel calls from bypassing limits.
  perform pg_advisory_xact_lock(hashtextextended(actor::text,90531));
  clock_now:=clock_timestamp();

  if actor=item.seller_id then
    select t.id into thread from soldkicks_bid_inquiries_private.threads t
    where t.id=p_thread and t.listing_id=p_listing and t.seller_id=actor;
    if thread is null then raise exception using errcode='PT404',message='Inquiry unavailable.'; end if;
  else
    if not item.storefront_bid_messages_enabled or item.storefront_starts_at>clock_now or item.ends_at<=clock_now then
      raise exception using errcode='PT409',message='This listing is not accepting questions.';
    end if;
    if p_thread is not null then
      select t.id into thread from soldkicks_bid_inquiries_private.threads t
      where t.id=p_thread and t.listing_id=p_listing and t.buyer_id=actor and t.seller_id=item.seller_id;
      if thread is null then raise exception using errcode='PT404',message='Inquiry unavailable.'; end if;
    end if;
  end if;

  if (select count(*) from soldkicks_bid_inquiries_private.messages m
      where m.author_id=actor and m.sent_at>clock_now-interval '1 minute')>=5
    or (select count(*) from soldkicks_bid_inquiries_private.messages m
        where m.author_id=actor and m.sent_at>clock_now-interval '1 hour')>=25
  then raise exception using errcode='PT429',message='You have sent several messages recently. Try again later.'; end if;

  if thread is null then
    insert into soldkicks_bid_inquiries_private.threads(listing_id,buyer_id,seller_id,bumped_at)
    values(p_listing,actor,item.seller_id,clock_now)
    on conflict(listing_id,buyer_id) do update set bumped_at=greatest(soldkicks_bid_inquiries_private.threads.bumped_at,excluded.bumped_at)
    returning id into thread;
  end if;
  insert into soldkicks_bid_inquiries_private.messages(thread_id,author_id,body,sent_at)
  values(thread,actor,note,clock_now);
  update soldkicks_bid_inquiries_private.threads set bumped_at=greatest(bumped_at,clock_now) where id=thread;

  return jsonb_build_object('threadId',thread);
end $$;

revoke all on function public.list_storefront_bid_inquiries(uuid,integer),
  public.read_storefront_bid_inquiry(uuid,uuid,integer),public.send_storefront_bid_inquiry(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.list_storefront_bid_inquiries(uuid,integer),
  public.read_storefront_bid_inquiry(uuid,uuid,integer),public.send_storefront_bid_inquiry(uuid,uuid,text)
  to authenticated;

commit;
