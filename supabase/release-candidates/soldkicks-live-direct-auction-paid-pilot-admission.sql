-- Production paid pilot: preserve the original fixed Preview roster and add
-- verified first-party buyer enrollment only for the approved live seller.
-- Apply with the full release, not as a standalone activation.
begin;

alter table soldkicks_auction_direct.host_rooms
  alter column buyer_a drop not null, alter column buyer_b drop not null,
  add constraint sk_pilot_room_roster_shape check (
    (buyer_a is not null and buyer_b is not null) or
    (buyer_a is null and buyer_b is null and seller_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6'
      and seller_account='acct_1Uk6uMQ6vSdwFPCm'));
alter table soldkicks_auction_direct.host_preparations
  alter column buyer_a drop not null, alter column buyer_b drop not null,
  add constraint sk_pilot_round_roster_shape check (
    (buyer_a is not null and buyer_b is not null) or
    (buyer_a is null and buyer_b is null and seller_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6'
      and seller_account='acct_1Uk6uMQ6vSdwFPCm'));

-- Single pilot admission switch. Closing it stops new admissions, starts and
-- raises without disabling verified terminal processing for accepted orders.
create table soldkicks_auction_direct.paid_pilot_admission (
  seller_id uuid primary key check(seller_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6')
    references public.marketplace_profiles(id),
  seller_account text not null check(seller_account='acct_1Uk6uMQ6vSdwFPCm'),
  admissions_open boolean not null default false
);
alter table soldkicks_auction_direct.paid_pilot_admission enable row level security;
revoke all on soldkicks_auction_direct.paid_pilot_admission from public,anon,authenticated,service_role;

-- Lock through the calling statement so the row cannot close while an
-- already-authorized database write is committing.
create function soldkicks_auction_direct.lock_pilot_admission(p_host uuid,p_account text)
returns boolean language plpgsql set search_path='' as $f$
begin
  perform 1 from soldkicks_auction_direct.paid_pilot_admission a
    where a.seller_id=p_host and a.seller_account=p_account and a.admissions_open for share;
  return found;
end
$f$;

create table soldkicks_auction_direct.paid_pilot_buyers (
  room_id uuid not null references soldkicks_auction_direct.host_rooms(room_id),
  buyer_id uuid not null references public.marketplace_profiles(id),
  enrolled_at timestamptz not null default clock_timestamp(),
  primary key(room_id,buyer_id)
);
alter table soldkicks_auction_direct.paid_pilot_buyers enable row level security;
revoke all on soldkicks_auction_direct.paid_pilot_buyers from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.pilot_confirmed_actor(p_actor uuid)
returns boolean language sql stable set search_path='' as $f$
  select exists(select 1 from auth.users u where u.id=p_actor and u.email_confirmed_at is not null
    and u.is_anonymous is false and coalesce(trim(u.email),'')<>'')
    and public.marketplace_account_is_banned(p_actor) is false
    and public.marketplace_user_trade_restricted(p_actor) is false
$f$;

create function soldkicks_auction_direct.pilot_roster_member(
 p_room uuid,p_seller uuid,p_account text,p_a uuid,p_b uuid,p_buyer uuid
) returns boolean language sql stable set search_path='' as $f$
  select coalesce(p_buyer<>p_seller and (
    (p_a is not null and p_b is not null and p_buyer in (p_a,p_b)) or
    (p_a is null and p_b is null and p_buyer<>'f15640dd-29a2-41d7-b095-53af68694072' and p_seller='9ed2292f-23c8-45e7-befd-1af15b9d43f6'
      and p_account='acct_1Uk6uMQ6vSdwFPCm' and exists(
        select 1 from soldkicks_auction_direct.paid_pilot_buyers b where b.room_id=p_room and b.buyer_id=p_buyer))
  ),false)
$f$;

create function soldkicks_auction_direct.pilot_merchant_ready(p_host uuid,p_account text)
returns boolean language sql stable security definer set search_path='' as $f$
  select coalesce(p_host='9ed2292f-23c8-45e7-befd-1af15b9d43f6' and p_account='acct_1Uk6uMQ6vSdwFPCm'
    and exists(select 1 from public.soldkicks_live_direct_seller_pilot p join public.marketplace_profiles m on m.id=p.profile_id
      where p.profile_id=p_host and p.stripe_account_id=p_account and m.stripe_account_id is null
       and p.consent_version='soldkicks-live-direct-onboarding-v1')
    and not exists(select 1 from public.sneaker_listings i where i.seller_id=p_host and i.is_official is true)
    and soldkicks_auction_direct.pilot_confirmed_actor(p_host)
    and soldkicks_auction_direct.host_legacy_fences_ready()
    and exists(select 1 from pg_catalog.pg_trigger t where t.tgrelid='public.bids'::regclass
      and t.tgname='soldkicks_pause_new_bids' and t.tgenabled='A')
    and exists(select 1 from pg_catalog.pg_trigger t where t.tgrelid='soldkicks_auction_direct.due_rounds'::regclass
      and t.tgname='soldkicks_direct_auction_round_shipping_guard' and t.tgenabled in ('O','A')),false)
$f$;

-- The verified owner may present the show without becoming the merchant of
-- record or changing Official Drops. No staff or other room may inherit it.
create table soldkicks_auction_direct.paid_pilot_host_delegates (
  presenter_id uuid primary key check(presenter_id='f15640dd-29a2-41d7-b095-53af68694072')
    references public.marketplace_profiles(id),
  merchant_id uuid not null check(merchant_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6')
    references public.marketplace_profiles(id),
  seller_account text not null check(seller_account='acct_1Uk6uMQ6vSdwFPCm'),
  presenter_email text not null check(presenter_email=lower(btrim(presenter_email))
    and position('@' in presenter_email)>1)
);
alter table soldkicks_auction_direct.paid_pilot_host_delegates enable row level security;
revoke all on soldkicks_auction_direct.paid_pilot_host_delegates from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.pilot_delegated_merchant(p_host uuid,p_account text)
returns uuid language sql stable set search_path='' as $f$
  select d.merchant_id from soldkicks_auction_direct.paid_pilot_host_delegates d
  join auth.users u on u.id=d.presenter_id and lower(btrim(u.email))=d.presenter_email
  join public.soldkicks_live_direct_seller_pilot e on e.profile_id=d.merchant_id and e.stripe_account_id=d.seller_account
  where d.presenter_id=p_host and d.seller_account=p_account
    and e.consent_version='soldkicks-live-direct-onboarding-v1'
    and soldkicks_auction_direct.pilot_confirmed_actor(d.presenter_id)
$f$;
revoke all on function soldkicks_auction_direct.pilot_delegated_merchant(uuid,text)
  from public,anon,authenticated,service_role;

create function public.soldkicks_auction_assert_pilot_browser_ready(p_host uuid,p_account text)
returns boolean language sql stable security definer set search_path='' as $f$
  select soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account)='9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid
    and soldkicks_auction_direct.pilot_merchant_ready('9ed2292f-23c8-45e7-befd-1af15b9d43f6',p_account)
$f$;

create function public.soldkicks_auction_pilot_admission_open(p_host uuid,p_account text)
returns boolean language sql stable security definer set search_path='' as $f$
  select exists(select 1 from soldkicks_auction_direct.paid_pilot_admission a
    where a.seller_id=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account) and a.seller_account=p_account and a.admissions_open)
$f$;

-- This identifies a canonical room even if its host is later moderated; callers
-- use it to suppress legacy purchase actions, not as a write authorization.
create function public.soldkicks_auction_is_pilot_room(p_room uuid,p_host uuid,p_account text)
returns boolean language sql stable security definer set search_path='' as $f$
  select exists(select 1 from soldkicks_auction_direct.host_rooms h
    where h.room_id=p_room and h.seller_id=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account) and h.seller_account=p_account
      and h.buyer_a is null and h.buyer_b is null)
$f$;

create function public.soldkicks_auction_prepare_pilot_room(p_seller uuid,p_account text,p_title text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare room public.live_streams%rowtype; merchant uuid;
begin
  if p_title is null or char_length(trim(p_title)) not between 1 and 100 or p_title ~ '[[:cntrl:]]'
    or public.soldkicks_auction_assert_pilot_browser_ready(p_seller,p_account) is not true then return null; end if;
  merchant:=soldkicks_auction_direct.pilot_delegated_merchant(p_seller,p_account);
  perform public.ensure_marketplace_live_access(p_seller);
  perform public.ensure_marketplace_live_access(merchant);
  perform 1 from public.soldkicks_live_direct_seller_pilot p where p.profile_id=merchant
    and p.stripe_account_id=p_account and p.consent_version='soldkicks-live-direct-onboarding-v1' for share;
  if not found or public.soldkicks_auction_assert_pilot_browser_ready(p_seller,p_account) is not true then return null; end if;
  select * into room from public.live_streams where seller_id=merchant and status<>'ended' for update;
  if found then
    if room.moderation_ended_at is not null or not public.soldkicks_auction_is_pilot_room(room.id,p_seller,p_account)
      then return null; end if;
  else
    insert into public.live_streams(seller_id,title) values(merchant,trim(p_title)) returning * into room;
    insert into soldkicks_auction_direct.host_rooms(room_id,seller_id,seller_account,buyer_a,buyer_b)
      values(room.id,merchant,p_account,null,null);
  end if;
  return jsonb_build_object('roomId',room.id,'state',room.status);
exception when unique_violation or foreign_key_violation then return null;
end
$f$;

create function public.soldkicks_auction_get_pilot_host_room(p_host uuid,p_account text)
returns jsonb language sql stable security definer set search_path='' as $f$
  select jsonb_build_object('id',r.id,'title',r.title,'status',r.status)
  from public.live_streams r join soldkicks_auction_direct.host_rooms h on h.room_id=r.id and h.seller_id=r.seller_id
  where r.seller_id=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account) and h.seller_account=p_account
    and h.buyer_a is null and h.buyer_b is null and r.status in ('preparing','live') and r.moderation_ended_at is null
$f$;

create function public.soldkicks_auction_list_pilot_lots(p_host uuid,p_account text)
returns jsonb language sql stable security definer set search_path='' as $f$
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'brand',i.brand,'model_name',i.model_name,
    'price_cents',i.price_cents) order by i.id),'[]'::jsonb) from (
    select x.id,x.brand,x.model_name,x.price_cents from public.sneaker_listings x
    where x.seller_id=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account)
      and x.status='queued' and x.listing_type='live_auction' and x.stream_id is null
      and x.is_official is false and x.is_dropship is false and x.product_category='sneakers'
      and x.moderated_at is null and x.live_moderated_at is null and x.live_auto_payment is false
      and coalesce(cardinality(x.photo_urls),0)>0 order by x.id limit 100
  ) i
$f$;

-- The presenter can queue only their own uploaded images for an in-hand pilot
-- lot. This never publishes the lot, updates other inventory, or enables legacy
-- payment. The recipient of settlement is selected by the private delegation.
create function public.soldkicks_auction_queue_pilot_inventory(p_host uuid,p_account text,p_item jsonb)
returns uuid language plpgsql security definer set search_path='' as $f$
declare merchant uuid; listing uuid; photos text[]; path text; cost integer; retail integer;
begin
  if public.soldkicks_auction_assert_pilot_browser_ready(p_host,p_account) is not true
    or p_item is null or jsonb_typeof(p_item)<>'object' or pg_column_size(p_item)>9000
    or p_item-array['brand','model_name','style_code_sku','size_system','us_size','main_color',
      'condition','box_status','description','footwear_sizing','footwear_category','price_cents',
      'retail_price_cents','photos','authenticity_attested']<>'{}'::jsonb
    or p_item->'authenticity_attested' is distinct from 'true'::jsonb then return null; end if;
  if jsonb_typeof(p_item->'photos') is distinct from 'array' or jsonb_typeof(p_item->'us_size') is distinct from 'number'
    or coalesce(jsonb_typeof(p_item->'price_cents'),'null') not in ('number','null')
    or coalesce(jsonb_typeof(p_item->'retail_price_cents'),'null') not in ('number','null')
    or p_item->>'condition' is null or p_item->>'condition' not in ('Deadstock','VNDS','Pre-Owned')
    or coalesce(p_item->>'size_system','') not in ('US','EU')
    or char_length(btrim(coalesce(p_item->>'brand',''))) not between 1 and 64 then return null; end if;
  if jsonb_array_length(p_item->'photos') not between 1 and 8 then return null; end if;
  if mod((p_item->>'us_size')::numeric,0.5)<>0
     or ((p_item->>'size_system')='US' and (p_item->>'us_size')::numeric not between 4 and 16)
     or ((p_item->>'size_system')='EU' and (p_item->>'us_size')::numeric not between 36 and 51)
     or coalesce(p_item->>'price_cents','500') !~ '^[0-9]{1,7}$'
     or (p_item->>'retail_price_cents' is not null and (p_item->>'retail_price_cents') !~ '^[0-9]{1,7}$')
     then return null; end if;
  cost:=coalesce((p_item->>'price_cents')::integer,500);
  retail:=(p_item->>'retail_price_cents')::integer;
  if cost not between 500 and 1000000 or retail is not null and retail not between 1 and 1000000 then return null; end if;
  merchant:=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account);
  if merchant is null then return null; end if;
  perform 1 from public.marketplace_profiles m where m.id=p_host for update;
  if not found then return null; end if;
  perform 1 from soldkicks_auction_direct.paid_pilot_host_delegates d where d.presenter_id=p_host
    and d.merchant_id=merchant and d.seller_account=p_account for share;
  if not found or public.soldkicks_auction_assert_pilot_browser_ready(p_host,p_account) is not true then return null; end if;
  photos:='{}';
  for path in select value from jsonb_array_elements_text(p_item->'photos') loop
    if path is null or path !~ ('^'||p_host::text||'/[A-Za-z0-9_-]{1,120}[.](jpg|png|webp)$')
      or not exists(select 1 from storage.objects o where o.bucket_id='sneaker-photos'
         and o.name=path and o.owner_id=p_host::text)
      or path=any(photos) then return null; end if;
    photos:=array_append(photos,path);
  end loop;
  photos:=array(select 'https://aloahvgxogdhyflipppr.supabase.co/storage/v1/object/public/sneaker-photos/'||x
    from unnest(photos) with ordinality p(x,n) order by n);
  select x.id into listing from public.sneaker_listings x
    where x.seller_id=merchant and x.photo_urls=photos and x.size_system=p_item->>'size_system'
      and x.us_size=(p_item->>'us_size')::numeric and x.listing_type='live_auction'
      and x.status='queued' and x.stream_id is null and x.is_official is false and x.is_dropship is false
      and x.moderated_at is null and x.live_moderated_at is null
    order by x.id limit 1;
  if found then return listing; end if;
  insert into public.sneaker_listings(
    seller_id,brand,model_name,style_code_sku,size_system,us_size,main_color,condition,box_status,description,
    footwear_sizing,footwear_category,price_cents,retail_price_cents,photo_urls,listing_type,status,
    is_official,is_dropship,product_category,live_auto_payment)
  values(merchant,btrim(p_item->>'brand'),coalesce(nullif(btrim(p_item->>'model_name'),''),'Sneaker'),
    coalesce(btrim(p_item->>'style_code_sku'),''),p_item->>'size_system',(p_item->>'us_size')::numeric,
    p_item->>'main_color',p_item->>'condition',coalesce(p_item->>'box_status','Not specified'),p_item->>'description',
    p_item->>'footwear_sizing',p_item->>'footwear_category',cost,retail,photos,'live_auction','queued',
    false,false,'sneakers',false) returning id into listing;
  return listing;
exception when check_violation or foreign_key_violation or numeric_value_out_of_range or invalid_text_representation then return null;
end
$f$;
revoke all on function public.soldkicks_auction_queue_pilot_inventory(uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_queue_pilot_inventory(uuid,text,jsonb) to service_role;

create function public.soldkicks_auction_enroll_pilot_buyer(p_room uuid,p_actor uuid,p_host uuid,p_account text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare merchant uuid;
begin
  merchant:=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account);
  if merchant is null or p_actor is null or p_actor in (p_host,merchant) or not soldkicks_auction_direct.pilot_confirmed_actor(p_actor)
   or public.soldkicks_auction_assert_pilot_browser_ready(p_host,p_account) is not true
   or not public.soldkicks_auction_is_pilot_room(p_room,p_host,p_account)
   or not soldkicks_auction_direct.lock_pilot_admission(merchant,p_account) then return false; end if;
  perform 1 from public.live_streams r where r.id=p_room and r.seller_id=merchant
    and r.status='live' and r.moderation_ended_at is null for share;
  if not found then return false; end if;
  perform 1 from soldkicks_auction_direct.host_preparations p where p.room_id=p_room
    and p.seller_id=merchant and p.seller_account=p_account and p.state='preparing' and p.prepare_until>clock_timestamp() for share;
  if not found then return false; end if;
  insert into soldkicks_auction_direct.paid_pilot_buyers(room_id,buyer_id)
    select p_room,p_actor from public.marketplace_profiles p where p.id=p_actor
    on conflict(room_id,buyer_id) do nothing;
  return exists(select 1 from soldkicks_auction_direct.paid_pilot_buyers b where b.room_id=p_room and b.buyer_id=p_actor);
end
$f$;

revoke all on function soldkicks_auction_direct.pilot_confirmed_actor(uuid),
 soldkicks_auction_direct.pilot_merchant_ready(uuid,text),
 public.soldkicks_auction_get_pilot_host_room(uuid,text),public.soldkicks_auction_list_pilot_lots(uuid,text),
 soldkicks_auction_direct.lock_pilot_admission(uuid,text),public.soldkicks_auction_pilot_admission_open(uuid,text),
 soldkicks_auction_direct.pilot_roster_member(uuid,uuid,text,uuid,uuid,uuid),
 public.soldkicks_auction_assert_pilot_browser_ready(uuid,text),
 public.soldkicks_auction_is_pilot_room(uuid,uuid,text),
 public.soldkicks_auction_prepare_pilot_room(uuid,text,text),
 public.soldkicks_auction_enroll_pilot_buyer(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_assert_pilot_browser_ready(uuid,text),
 public.soldkicks_auction_get_pilot_host_room(uuid,text),public.soldkicks_auction_list_pilot_lots(uuid,text),
 public.soldkicks_auction_pilot_admission_open(uuid,text),
 public.soldkicks_auction_is_pilot_room(uuid,uuid,text),
 public.soldkicks_auction_prepare_pilot_room(uuid,text,text),
 public.soldkicks_auction_enroll_pilot_buyer(uuid,uuid,uuid,text) to service_role;


create or replace function public.soldkicks_auction_pilot_host(
 p_operation text,p_actor uuid,p_account text,p_room uuid,
 p_round uuid default null,p_listing uuid default null,p_opening int default null,
 p_buyer_a uuid default null,p_buyer_b uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $host$
declare room public.live_streams%rowtype;
 h soldkicks_auction_direct.host_rooms%rowtype;
 prep soldkicks_auction_direct.host_preparations%rowtype;
 item public.sneaker_listings%rowtype;
 t timestamptz; opens timestamptz; closes timestamptz; n int; fence_ready boolean; live_roster boolean; required_ready int; presenter uuid:=p_actor;
begin
 if p_operation is null or p_operation not in ('open_broadcast','prepare','start','cancel','end_broadcast','status') or
    p_actor is null or p_account is null or p_room is null then return jsonb_build_object('state','unavailable'); end if;
 if exists(select 1 from soldkicks_auction_direct.host_rooms h0
     where h0.room_id=p_room and h0.buyer_a is null and h0.buyer_b is null) then
   p_actor:=soldkicks_auction_direct.pilot_delegated_merchant(presenter,p_account);
   if p_actor is null then return jsonb_build_object('state','unavailable'); end if;
   if p_operation in ('open_broadcast','prepare','start') then perform public.ensure_marketplace_live_access(presenter); end if;
 end if;
 perform 1 from public.marketplace_profiles s where s.id=p_actor and s.stripe_account_id is null for update;
 if not found or exists(select 1 from public.sneaker_listings x where x.seller_id=p_actor and x.is_official is true)
   then return jsonb_build_object('state','unavailable'); end if;
 perform 1 from public.soldkicks_live_direct_seller_pilot e where e.profile_id=p_actor
   and e.stripe_account_id=p_account and e.consent_version='soldkicks-live-direct-onboarding-v1' for share;
 if not found then return jsonb_build_object('state','unavailable'); end if;
 -- Let the same ordinary restriction check protect admissions, while allowing
 -- an already suspended owner to close/cancel an unstarted own pilot room.
 if p_operation in ('open_broadcast','prepare','start') then
   perform public.ensure_marketplace_live_access(p_actor);
   if public.marketplace_user_trade_restricted(p_actor) is distinct from false then
     return jsonb_build_object('state','unavailable'); end if;
 end if;
 select * into room from public.live_streams where id=p_room and seller_id=p_actor for update;
 if not found then return jsonb_build_object('state','unavailable'); end if;
 select * into h from soldkicks_auction_direct.host_rooms where room_id=p_room;
 live_roster:=coalesce(p_actor='9ed2292f-23c8-45e7-befd-1af15b9d43f6' and p_account='acct_1Uk6uMQ6vSdwFPCm'
   and h.room_id is not null and h.buyer_a is null and h.buyer_b is null,false);
 required_ready:=case when live_roster then 1 else 2 end;
 if live_roster and p_operation in ('open_broadcast','prepare','start') and
   (public.soldkicks_auction_assert_pilot_browser_ready(presenter,p_account) is not true or
     (p_operation in ('prepare','start') and not soldkicks_auction_direct.lock_pilot_admission(p_actor,p_account)))
   then return jsonb_build_object('state','unavailable'); end if;
 if p_operation='open_broadcast' then
   if p_round is not null or p_listing is not null or p_opening is not null or
      room.status not in ('preparing','live') or room.moderation_ended_at is not null or room.pinned_listing_id is not null or
      (live_roster and (p_buyer_a is not null or p_buyer_b is not null)) or
      (not live_roster and (p_buyer_a is null or p_buyer_b is null or p_buyer_a=p_buyer_b or p_actor in (p_buyer_a,p_buyer_b)))
     then return jsonb_build_object('state','unavailable'); end if;
   if h.room_id is null then
      if room.status<>'preparing' then return jsonb_build_object('state','unavailable'); end if;
      insert into soldkicks_auction_direct.host_rooms values(p_room,p_actor,p_account,p_buyer_a,p_buyer_b);
   elsif row(h.seller_id,h.seller_account,h.buyer_a,h.buyer_b) is distinct from row(p_actor,p_account,p_buyer_a,p_buyer_b) then
      return jsonb_build_object('state','unavailable');
   end if;
   update public.live_streams set status='live' where id=p_room;
   return jsonb_build_object('state','live','roomId',p_room);
 end if;
 if h.room_id is null or row(h.seller_id,h.seller_account) is distinct from row(p_actor,p_account)
   or p_buyer_a is not null or p_buyer_b is not null then return jsonb_build_object('state','unavailable'); end if;
 if p_operation<>'end_broadcast' and (room.status<>'live' or room.moderation_ended_at is not null)
   then return jsonb_build_object('state','unavailable'); end if;
 if p_operation='status' then
   if p_round is not null or p_listing is not null or p_opening is not null then return jsonb_build_object('state','unavailable'); end if;
   select * into prep from soldkicks_auction_direct.host_preparations where room_id=p_room and state='preparing' for share;
   if found then
     t:=clock_timestamp();
     return jsonb_build_object('state',case when t>=prep.prepare_until then 'preparation_expired' else 'preparing' end,
       'roomId',p_room,'roundId',prep.round_id,'listingId',prep.listing_id,'openingBidCents',prep.opening_cents,
       'readyCount',soldkicks_auction_direct.host_preparation_ready_count(prep,t),'requiredCount',required_ready);
   end if;
   return coalesce((select jsonb_build_object('state',state,'roomId',room_id,'roundId',round_id,'listingId',listing_id,
     'openedAt',opened_at,'closesAt',closes_at) from soldkicks_auction_direct.due_rounds
     where room_id=p_room and state in ('open','claimed') limit 1),jsonb_build_object('state','live','roomId',p_room));
 end if;
 if p_operation='end_broadcast' then
   if p_round is not null or p_listing is not null or p_opening is not null then return jsonb_build_object('state','unavailable'); end if;
   if exists(select 1 from soldkicks_auction_direct.due_rounds r where r.room_id=p_room and r.state in ('open','claimed'))
     or room.pinned_listing_id is not null then return jsonb_build_object('state','auction_in_progress'); end if;
   update soldkicks_auction_direct.host_preparations set state='canceled'
     where room_id=p_room and state='preparing';
   update public.live_streams set status='ended' where id=p_room and status in ('preparing','live');
   return jsonb_build_object('state','ended','roomId',p_room);
 end if;
 if p_operation='prepare' then
   if p_round is not null or p_listing is null or p_opening is null or p_opening not between 500 and 1000000
     or room.pinned_listing_id is not null
     or exists(select 1 from soldkicks_auction_direct.due_rounds r where r.room_id=p_room and r.state in ('open','claimed'))
     then return jsonb_build_object('state','unavailable'); end if;
   select * into prep from soldkicks_auction_direct.host_preparations where room_id=p_room and state='preparing' for update;
   if found then
     if row(prep.listing_id,prep.opening_cents) is distinct from row(p_listing,p_opening) or clock_timestamp()>=prep.prepare_until
       then return jsonb_build_object('state','existing_preparation','roundId',prep.round_id); end if;
     return jsonb_build_object('state','preparing','roundId',prep.round_id);
   end if;
 else
   if p_round is null or p_listing is not null or p_opening is not null then return jsonb_build_object('state','unavailable'); end if;
   select * into prep from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
   if not found then return jsonb_build_object('state','unavailable'); end if;
   if p_operation='cancel' then
     if prep.state='published' then return jsonb_build_object('state','auction_in_progress'); end if;
     if prep.state='preparing' then update soldkicks_auction_direct.host_preparations set state='canceled' where round_id=p_round; end if;
     return jsonb_build_object('state','canceled','roundId',p_round); -- Listing has never left queue.
   end if;
   if prep.state='published' then
     return (select jsonb_build_object('state',state,'roundId',round_id,'openedAt',opened_at,'closesAt',closes_at)
       from soldkicks_auction_direct.due_rounds where round_id=p_round);
   end if;
   if prep.state<>'preparing' or room.pinned_listing_id is not null then return jsonb_build_object('state','unavailable'); end if;
 end if;
 select * into item from public.sneaker_listings where id=coalesce(p_listing,prep.listing_id)
   and seller_id=p_actor and listing_type='live_auction' and status='queued' and stream_id is null
   and is_official is false and is_dropship is false and product_category='sneakers'
   and moderated_at is null and live_moderated_at is null and coalesce(cardinality(photo_urls),0)>0 for update;
 if not found
   or exists(select 1 from public.orders o where o.listing_id=item.id)
   or exists(select 1 from public.live_bid_holds w where w.listing_id=item.id and w.released_at is null)
   or exists(select 1 from soldkicks_auction_direct.due_rounds r where r.listing_id=item.id and r.state in ('open','claimed'))
   then return jsonb_build_object('state','unavailable'); end if;
 t:=clock_timestamp();
 if p_operation='prepare' then
   insert into soldkicks_auction_direct.host_preparations(room_id,listing_id,seller_id,seller_account,buyer_a,buyer_b,
     opening_cents,created_at,prepare_until)
     values(p_room,item.id,p_actor,p_account,h.buyer_a,h.buyer_b,p_opening,t,t+interval '15 minutes')
     returning * into prep;
   return jsonb_build_object('state','preparing','roundId',prep.round_id);
 end if;
 if t>=prep.prepare_until then return jsonb_build_object('state','preparation_expired'); end if;
 n:=soldkicks_auction_direct.host_preparation_ready_count(prep,t);
 if n<required_ready then return jsonb_build_object('state','awaiting_buyers','requiredCount',required_ready); end if;
 -- Existing legacy DB routines must never reach a published canonical room.
 -- A separately reviewed migration must provide a fixed, verified fence
 -- attestation function; absent or disabled must keep this writer dormant.
 if to_regprocedure('soldkicks_auction_direct.host_legacy_fences_ready()') is null
   then return jsonb_build_object('state','unavailable'); end if;
 execute 'select soldkicks_auction_direct.host_legacy_fences_ready()' into fence_ready;
 if fence_ready is distinct from true then return jsonb_build_object('state','unavailable'); end if;
 opens:=clock_timestamp(); closes:=opens+interval '5 minutes';
 if opens>=prep.prepare_until then return jsonb_build_object('state','preparation_expired'); end if;
 insert into soldkicks_auction_direct.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,
   opened_at,closes_at,state,opening_cents,increment_cents)
   values(p_round,p_room,item.id,p_actor,p_account,opens,closes,'open',prep.opening_cents,100);
 update public.sneaker_listings set stream_id=p_room,status='active',live_auto_payment=false,
   ends_at=closes,live_round_started_at=opens,price_cents=prep.opening_cents where id=item.id;
 update public.live_streams set pinned_listing_id=item.id where id=p_room;
 update soldkicks_auction_direct.host_preparations set state='published' where round_id=p_round;
 return jsonb_build_object('state','open','roundId',p_round,'openedAt',opens,'closesAt',closes);
exception when unique_violation or foreign_key_violation then return jsonb_build_object('state','unavailable');
end;
$host$;

create or replace function soldkicks_auction_direct.actor_room_matches(p_room uuid,p_actor uuid,p_host uuid,p_account text)
returns boolean language sql stable security definer set search_path='' as $scope$
 select exists(select 1 from soldkicks_auction_direct.host_rooms h
   join public.live_streams r on r.id=h.room_id and r.seller_id=h.seller_id
   join public.soldkicks_live_direct_seller_pilot e on e.profile_id=h.seller_id and e.stripe_account_id=h.seller_account
   join public.marketplace_profiles s on s.id=h.seller_id
   join public.marketplace_profiles a on a.id=p_actor
   where h.room_id=p_room and h.seller_id=p_host and h.seller_account=p_account
     and p_account~'^acct_[A-Za-z0-9]{4,120}$' and p_account<>'acct_1UhWcfL3kS8Xmdg8'
     and e.consent_version='soldkicks-live-direct-onboarding-v1' and s.stripe_account_id is null
     and r.status='live' and r.moderation_ended_at is null
     and (p_actor in (h.seller_id,h.buyer_a,h.buyer_b) or
       (h.buyer_a is null and h.buyer_b is null and soldkicks_auction_direct.pilot_confirmed_actor(p_actor)))
     and public.marketplace_account_is_banned(h.seller_id) is false
     and public.marketplace_user_trade_restricted(h.seller_id) is false
     and public.marketplace_account_is_banned(p_actor) is false
     and public.marketplace_user_trade_restricted(p_actor) is false
     and not exists(select 1 from public.sneaker_listings item where item.seller_id=h.seller_id and item.is_official is true))
$scope$;

create or replace function soldkicks_auction_direct.host_preparation_ready_count(
  prep soldkicks_auction_direct.host_preparations,p_at timestamptz
) returns int language plpgsql stable set search_path='' as $ready$
declare matched int;
begin
 if prep.state<>'preparing' or p_at>=prep.prepare_until then return 0; end if;
 select count(*) into matched from (
   select b.buyer_id,b.consent_id,count(*) over(partition by b.session_id) sessions,
     count(*) over(partition by b.customer_id) customers,count(*) over(partition by b.payment_method_id) methods
   from soldkicks_auction_direct.buyer_setup_consent b where b.round_id=prep.round_id and b.room_id=prep.room_id and
     b.account_id=prep.seller_account and soldkicks_auction_direct.pilot_roster_member(prep.room_id,prep.seller_id,prep.seller_account,prep.buyer_a,prep.buyer_b,b.buyer_id) and b.state='ready' and
     (prep.buyer_a is not null or soldkicks_auction_direct.pilot_confirmed_actor(b.buyer_id))
     and b.consent_id is not null and b.session_id is not null and b.customer_id is not null and b.payment_method_id is not null and
     b.verified_at between prep.created_at and p_at and
     public.marketplace_account_is_banned(b.buyer_id) is false and public.marketplace_user_trade_restricted(b.buyer_id) is false
 ) x where x.sessions=1 and x.customers=1 and x.methods=1
   and public.soldkicks_auction_has_buyer_shipping(prep.room_id,prep.round_id,x.buyer_id,x.consent_id);
 return matched;
end;
$ready$;

create or replace function public.soldkicks_auction_read_actor_view(p_room uuid,p_actor uuid,p_host uuid,p_account text)
returns jsonb language plpgsql stable security definer set search_path='' as $view$
declare h soldkicks_auction_direct.host_rooms; p soldkicks_auction_direct.host_preparations;
  r soldkicks_auction_direct.due_rounds; t timestamptz:=statement_timestamp();
  phase text; next_cents integer; starts timestamptz; ends timestamptz;
  card boolean:=false; shipping boolean:=false; eligible boolean:=false; consent uuid; response jsonb;
begin
 if public.soldkicks_auction_is_pilot_room(p_room,p_host,p_account) then
   if p_actor=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account) then return null; end if;
   if p_actor=p_host then p_actor:=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account); end if;
   p_host:=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account);
 elsif exists(select 1 from soldkicks_auction_direct.host_rooms h0
   where h0.room_id=p_room and h0.buyer_a is null and h0.buyer_b is null) then return null;
 end if;
 if not soldkicks_auction_direct.actor_room_matches(p_room,p_actor,p_host,p_account) then return null; end if;
 select * into h from soldkicks_auction_direct.host_rooms where room_id=p_room;
 select * into p from soldkicks_auction_direct.host_preparations x where x.room_id=p_room and x.seller_id=p_host
  and x.seller_account=p_account and row(x.buyer_a,x.buyer_b) is not distinct from row(h.buyer_a,h.buyer_b)
  and x.state='preparing' and x.prepare_until>t order by x.created_at desc limit 1;
 if found then
   phase:='preparing'; next_cents:=p.opening_cents;
 else
   select x.* into r from soldkicks_auction_direct.due_rounds x
    join soldkicks_auction_direct.host_preparations y on y.round_id=x.round_id and y.room_id=x.room_id and
      y.seller_id=x.seller_id and y.seller_account=x.seller_account and y.listing_id=x.listing_id
    where x.room_id=p_room and x.seller_id=p_host and x.seller_account=p_account and y.state='published'
      and row(y.buyer_a,y.buyer_b) is not distinct from row(h.buyer_a,h.buyer_b)
    order by x.opened_at desc,x.round_id limit 1;
   if not found then return null; end if;
   select * into p from soldkicks_auction_direct.host_preparations where round_id=r.round_id;
   starts:=r.opened_at; ends:=r.closes_at;
   phase:=case r.state when 'paid_terminal' then 'paid' when 'zero_capture_terminal' then 'relisted'
     when 'no_bid' then 'closed' when 'canceled' then 'canceled' else 'settling' end;
   if r.state='open' and t>=r.opened_at and t<r.closes_at and exists (
     select 1 from public.live_streams v join public.sneaker_listings i on i.id=v.pinned_listing_id
     where v.id=r.room_id and v.pinned_listing_id=r.listing_id and i.seller_id=r.seller_id and i.status='active'
       and i.listing_type='live_auction' and i.is_official is false and i.is_dropship is false and i.stream_id=r.room_id
       and i.moderated_at is null and i.live_moderated_at is null and i.live_auto_payment is false
       and i.ends_at=r.closes_at and i.live_round_started_at=r.opened_at) then
     phase:='open';
     select coalesce(max(amount_cents)+r.increment_cents,r.opening_cents) into next_cents
       from soldkicks_auction_direct.accepted_bids where round_id=r.round_id;
     if next_cents>1000000 then phase:='closed'; next_cents:=null; end if;
   end if;
 end if;
 if p_actor<>p_host then
   select c.consent_id into consent from soldkicks_auction_direct.buyer_setup_consent c
     where c.room_id=p_room and c.round_id=p.round_id and c.account_id=p_account and c.buyer_id=p_actor
       and c.state='ready' and c.verified_at between p.created_at and t and c.session_id is not null
       and c.payment_method_id is not null and not exists (select 1 from soldkicks_auction_direct.buyer_setup_consent peer
         where peer.round_id=c.round_id and peer.buyer_id<>c.buyer_id and peer.state='ready' and
           (peer.session_id=c.session_id or peer.customer_id=c.customer_id or peer.payment_method_id=c.payment_method_id));
   card:=found;
   shipping:=card and public.soldkicks_auction_has_buyer_shipping(p_room,p.round_id,p_actor,consent);
   eligible:=phase='preparing' or (phase='open' and soldkicks_auction_direct.pilot_roster_member(p.room_id,p.seller_id,p.seller_account,p.buyer_a,p.buyer_b,p_actor));
 end if;
 response:=jsonb_build_object('roomId',p_room,'roundId',p.round_id,'state',phase,'serverNow',t,
   'startsAt',starts,'endsAt',ends,'nextCents',next_cents,'canBid',eligible,'readyToBid',eligible and card and shipping);
 if p_actor=p_host then
   return response||jsonb_build_object('readyCount',soldkicks_auction_direct.host_preparation_ready_count(p,t)) ||
     case when h.buyer_a is null then jsonb_build_object('requiredCount',1) else '{}'::jsonb end;
 end if;
 return response||jsonb_build_object('cardReady',card,'shippingReady',shipping);
end;
$view$;

create or replace function public.soldkicks_auction_save_actor_shipping(
 p_room uuid,p_round uuid,p_actor uuid,p_host uuid,p_account text,p_address jsonb
) returns boolean language plpgsql security definer set search_path='' as $save$
declare prep soldkicks_auction_direct.host_preparations; consent uuid;
begin
 if public.soldkicks_auction_is_pilot_room(p_room,p_host,p_account) then
   if p_actor=p_host then return false; end if;
   p_host:=soldkicks_auction_direct.pilot_delegated_merchant(p_host,p_account);
 elsif exists(select 1 from soldkicks_auction_direct.host_rooms h0
   where h0.room_id=p_room and h0.buyer_a is null and h0.buyer_b is null) then return false;
 end if;
 if p_actor is null or p_actor=p_host or p_address is null or pg_column_size(p_address)>4096
   or not soldkicks_auction_direct.actor_room_matches(p_room,p_actor,p_host,p_account) then return false; end if;
 perform 1 from public.live_streams r where r.id=p_room and r.seller_id=p_host
   and r.status='live' and r.moderation_ended_at is null for share;
 if not found then return false; end if;
 select * into prep from soldkicks_auction_direct.host_preparations p where p.round_id=p_round and p.room_id=p_room
  and p.seller_id=p_host and p.seller_account=p_account and p.state='preparing' and soldkicks_auction_direct.pilot_roster_member(p.room_id,p.seller_id,p.seller_account,p.buyer_a,p.buyer_b,p_actor) for update;
 if not found or prep.prepare_until<=clock_timestamp() then return false; end if;
 select c.consent_id into consent from soldkicks_auction_direct.buyer_setup_consent c where c.round_id=p_round and c.room_id=p_room
   and c.buyer_id=p_actor and c.account_id=p_account and c.state='ready'
   and c.verified_at between prep.created_at and clock_timestamp() for update;
 if not found then return false; end if;
 return public.soldkicks_auction_save_buyer_shipping(p_room,p_round,p_actor,consent,p_address);
end;
$save$;

create or replace function public.soldkicks_auction_reserve_buyer_setup(p_room uuid,p_round uuid,p_buyer uuid,p_customer text,p_version text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare h soldkicks_auction_direct.host_preparations%rowtype;
  r soldkicks_auction_direct.buyer_setup_consent%rowtype;
begin
  if p_buyer is null or p_customer is null or p_customer !~ '^cus_[A-Za-z0-9]+$'
    or p_version is distinct from 'soldkicks-direct-auction-card-v1' then return null; end if;
  select * into h from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
  if not found or h.state<>'preparing' or clock_timestamp()>=h.prepare_until or
    p_buyer=h.seller_id or not soldkicks_auction_direct.pilot_roster_member(h.room_id,h.seller_id,h.seller_account,h.buyer_a,h.buyer_b,p_buyer) or (h.buyer_a is null and not soldkicks_auction_direct.pilot_confirmed_actor(p_buyer)) then return null; end if;
  insert into soldkicks_auction_direct.buyer_setup_consent(round_id,room_id,buyer_id,account_id,customer_id)
    values(h.round_id,h.room_id,p_buyer,h.seller_account,p_customer) on conflict(round_id,buyer_id) do nothing;
  select * into r from soldkicks_auction_direct.buyer_setup_consent where round_id=p_round and buyer_id=p_buyer;
  if r.customer_id is distinct from p_customer or r.account_id is distinct from h.seller_account then return null; end if;
  return soldkicks_auction_direct.project_buyer_setup(r);
end
$f$;

create or replace function public.soldkicks_auction_get_buyer_setup(p_room uuid,p_round uuid,p_buyer uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
  select soldkicks_auction_direct.project_buyer_setup(r)
  from soldkicks_auction_direct.buyer_setup_consent r
  join soldkicks_auction_direct.host_preparations h on h.round_id=r.round_id and h.room_id=r.room_id and h.seller_account=r.account_id
  where r.room_id=p_room and r.round_id=p_round and r.buyer_id=p_buyer
    and soldkicks_auction_direct.pilot_roster_member(h.room_id,h.seller_id,h.seller_account,h.buyer_a,h.buyer_b,p_buyer) and (h.state='published' and r.state='ready' or h.state='preparing' and clock_timestamp()<h.prepare_until)
$f$;

create or replace function public.soldkicks_auction_bind_buyer_setup(p_room uuid,p_round uuid,p_buyer uuid,p_consent uuid,p_session text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare h soldkicks_auction_direct.host_preparations%rowtype;
begin
  if p_session is null or p_session !~ '^cs_live_[A-Za-z0-9_]+$' then return false; end if;
  select * into h from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
  if not found or h.state<>'preparing' or clock_timestamp()>=h.prepare_until or not soldkicks_auction_direct.pilot_roster_member(h.room_id,h.seller_id,h.seller_account,h.buyer_a,h.buyer_b,p_buyer) or (h.buyer_a is null and not soldkicks_auction_direct.pilot_confirmed_actor(p_buyer)) then return false; end if;
  update soldkicks_auction_direct.buyer_setup_consent set session_id=p_session,state='session_bound'
    where round_id=p_round and room_id=p_room and buyer_id=p_buyer and consent_id=p_consent and account_id=h.seller_account
      and (state='reserved' or (state='session_bound' and session_id=p_session));
  return found;
end
$f$;

create or replace function public.soldkicks_auction_mark_buyer_setup_ready(p_room uuid,p_round uuid,p_buyer uuid,p_consent uuid,
  p_session text,p_setup text,p_method text) returns boolean language plpgsql security definer set search_path='' as $f$
declare h soldkicks_auction_direct.host_preparations%rowtype;
begin
  if p_setup is null or p_setup !~ '^seti_[A-Za-z0-9]+$' or p_method is null or p_method !~ '^pm_[A-Za-z0-9]+$' then return false; end if;
  select * into h from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
  if not found or h.state<>'preparing' or clock_timestamp()>=h.prepare_until or not soldkicks_auction_direct.pilot_roster_member(h.room_id,h.seller_id,h.seller_account,h.buyer_a,h.buyer_b,p_buyer) or (h.buyer_a is null and not soldkicks_auction_direct.pilot_confirmed_actor(p_buyer)) then return false; end if;
  update soldkicks_auction_direct.buyer_setup_consent set state='ready',setup_intent_id=p_setup,payment_method_id=p_method,
    verified_at=coalesce(verified_at,clock_timestamp())
    where round_id=p_round and room_id=p_room and buyer_id=p_buyer and consent_id=p_consent
      and session_id=p_session and account_id=h.seller_account
      and (state='session_bound' or (state='ready' and setup_intent_id=p_setup and payment_method_id=p_method));
  return found;
end
$f$;

create or replace function public.soldkicks_auction_save_buyer_shipping(
 p_room uuid,p_round uuid,p_buyer uuid,p_consent uuid,p_address jsonb
) returns boolean language plpgsql security definer set search_path='' as $save$
declare p soldkicks_auction_direct.host_preparations; c soldkicks_auction_direct.buyer_setup_consent;
begin
 if p_buyer is null or p_consent is null or pg_column_size(p_address)>4096
   or not soldkicks_auction_direct.order_address_ok(p_address)
   or p_address->'address'->>'state' not in (
     'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO',
     'MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY','DC')
   then return false; end if;
 select * into p from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
 if not found or p.state<>'preparing' or p.prepare_until<=clock_timestamp() or not soldkicks_auction_direct.pilot_roster_member(p.room_id,p.seller_id,p.seller_account,p.buyer_a,p.buyer_b,p_buyer) then return false; end if;
 select * into c from soldkicks_auction_direct.buyer_setup_consent
   where round_id=p_round and room_id=p_room and buyer_id=p_buyer and account_id=p.seller_account and consent_id=p_consent
     and state='ready' and verified_at is not null for update;
 if not found then return false; end if;
 insert into soldkicks_auction_direct.buyer_shipping_evidence(round_id,room_id,buyer_id,account_id,consent_id,shipping)
   values(p_round,p_room,p_buyer,c.account_id,c.consent_id,p_address)
   on conflict(round_id,buyer_id) do update set shipping=excluded.shipping,accepted_at=clock_timestamp()
     where buyer_shipping_evidence.consent_id=excluded.consent_id and buyer_shipping_evidence.account_id=excluded.account_id
       and buyer_shipping_evidence.room_id=excluded.room_id;
 return found;
end;
$save$;

create or replace function public.soldkicks_auction_has_buyer_shipping(p_room uuid,p_round uuid,p_buyer uuid,p_consent uuid)
returns boolean language sql stable security definer set search_path='' as $has$
 select exists(select 1 from soldkicks_auction_direct.buyer_shipping_evidence s
   join soldkicks_auction_direct.buyer_setup_consent c using(round_id,room_id,buyer_id,account_id,consent_id)
   join soldkicks_auction_direct.host_preparations h on h.round_id=s.round_id and h.room_id=s.room_id and h.seller_account=s.account_id
   where s.room_id=p_room and s.round_id=p_round and s.buyer_id=p_buyer and s.consent_id=p_consent
     and c.state='ready' and c.verified_at<=s.accepted_at and soldkicks_auction_direct.pilot_roster_member(h.room_id,h.seller_id,h.seller_account,h.buyer_a,h.buyer_b,p_buyer)
     and (h.state='published' or (h.state='preparing' and h.prepare_until>statement_timestamp()))
     and soldkicks_auction_direct.order_address_ok(s.shipping))
$has$;

create or replace function public.soldkicks_auction_reserve_provider_lane(
  p_round uuid,p_claim uuid,p_lane text,p_key text,p_intent text
) returns boolean language plpgsql security definer set search_path='' as $gate$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  c soldkicks_auction_direct.claims%rowtype;
  s soldkicks_auction_direct.winner_stock_reservations%rowtype;
  trusted_address jsonb;
begin
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round and state='claimed';
  if not found then return false; end if;
  -- Require the exact active pin when first reserving. Later retries do not
  -- depend on the host keeping the old pin or broadcast open.
  select * into s from soldkicks_auction_direct.winner_stock_reservations where listing_id=r.listing_id;
  if not found then
    perform 1 from public.live_streams room
      where room.id=r.room_id and room.seller_id=r.seller_id and room.status='live'
        and room.pinned_listing_id=r.listing_id for share;
    if not found then return false; end if;
  end if;
  perform 1 from public.sneaker_listings item
    where item.id=r.listing_id and item.seller_id=r.seller_id and item.status='active'
      and item.moderated_at is null and item.live_moderated_at is null
      and item.listing_type='live_auction' and item.is_official is false and item.is_dropship is false
    for update;
  if not found then return false; end if;
  select * into c from soldkicks_auction_direct.claims where round_id=p_round for update;
  if not found or row(c.claim_key,c.seller_id,c.seller_account) is distinct from row(p_claim,r.seller_id,r.seller_account)
    or exists(select 1 from public.orders o where o.listing_id=r.listing_id
      and (o.stripe_session_id is not null or o.stripe_payment_intent_id is not null
        or o.status is null or o.status not in ('expired','failed','cancelled')))
    or exists(select 1 from public.live_bid_holds h where h.listing_id=r.listing_id and h.released_at is null)
    then return false; end if;
  select * into s from soldkicks_auction_direct.winner_stock_reservations where listing_id=r.listing_id;
  if found then
    if row(s.room_id,s.round_id,s.claim_key) is distinct from row(r.room_id,r.round_id,p_claim)
      then return false; end if;
  elsif p_lane is distinct from 'create' or c.stripe_intent is not null
    or exists(select 1 from soldkicks_auction_direct.provider_attempts where round_id=p_round)
    then return false;
  end if;
  -- The claim's own buyer, exact consent and published room choose the
  -- immutable address. A picker/worker cannot supply an alternate address.
  select source.shipping into trusted_address from soldkicks_auction_direct.buyer_shipping_evidence source
    join soldkicks_auction_direct.buyer_setup_consent agreed using(round_id,room_id,buyer_id,account_id,consent_id)
    join soldkicks_auction_direct.host_preparations prep on prep.round_id=source.round_id and prep.room_id=source.room_id
      and prep.seller_account=source.account_id and prep.seller_id=c.seller_id and prep.listing_id=r.listing_id and prep.state='published'
    where source.round_id=c.round_id and source.room_id=r.room_id and source.buyer_id=c.buyer_id
      and source.account_id=c.seller_account and source.consent_id=c.consent_id and agreed.state='ready'
      and agreed.verified_at<=source.accepted_at and source.accepted_at<=r.opened_at
      and soldkicks_auction_direct.pilot_roster_member(prep.room_id,prep.seller_id,prep.seller_account,prep.buyer_a,prep.buyer_b,source.buyer_id);
  if not found or not soldkicks_auction_direct.order_address_ok(trusted_address) then return false; end if;
  if not public.soldkicks_auction_seal_winner_shipping(p_round,p_claim,c.buyer_id,c.consent_id,trusted_address)
    then return false; end if;
  if not soldkicks_auction_direct.soldkicks_auction_reserve_provider_lane(p_round,p_claim,p_lane,p_key,p_intent)
    then return false; end if;
  insert into soldkicks_auction_direct.winner_stock_reservations values(r.listing_id,r.room_id,p_round,p_claim)
    on conflict(listing_id) do nothing;
  return true;
end;
$gate$;

create or replace function soldkicks_auction_direct.assert_round_shipping_ready()
returns trigger language plpgsql security definer set search_path='' as $host$
declare prep soldkicks_auction_direct.host_preparations; n integer;
begin
 if new.state<>'open' then raise exception 'Direct auction must start open'; end if;
 select * into prep from soldkicks_auction_direct.host_preparations where round_id=new.round_id and room_id=new.room_id
   and listing_id=new.listing_id and seller_id=new.seller_id and seller_account=new.seller_account for share;
 if not found or prep.state<>'preparing' or new.opened_at>=prep.prepare_until
   then raise exception 'Direct auction preparation unavailable'; end if;
 select count(*) into n from soldkicks_auction_direct.buyer_shipping_evidence a
   join soldkicks_auction_direct.buyer_setup_consent c using(round_id,room_id,buyer_id,account_id,consent_id)
   where a.round_id=new.round_id and a.room_id=new.room_id and a.account_id=new.seller_account
     and soldkicks_auction_direct.pilot_roster_member(prep.room_id,prep.seller_id,prep.seller_account,prep.buyer_a,prep.buyer_b,a.buyer_id) and c.state='ready'
     and c.verified_at<=a.accepted_at and a.accepted_at<=new.opened_at
     and soldkicks_auction_direct.order_address_ok(a.shipping);
 if (prep.buyer_a is null and n<1) or (prep.buyer_a is not null and n<>2) then raise exception 'Required buyers must confirm shipping before starting'; end if;
 return new;
end;
$host$;

create or replace function public.soldkicks_auction_reserve_entry(
  p_round uuid,p_buyer uuid,p_consent uuid,p_seller_account text,p_customer text,p_method text
) returns jsonb language plpgsql security definer set search_path='' as $reserve$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  a soldkicks_auction_direct.entry_attempts%rowtype;
  t timestamptz;
begin
  if p_round is null or p_buyer is null or p_consent is null or p_seller_account is null or
     p_customer is null or p_customer!~'^cus_[A-Za-z0-9]{4,120}$' or
     p_method is null or p_method!~'^pm_[A-Za-z0-9]{4,120}$' then
    return jsonb_build_object('outcome','unavailable');
  end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round for update;
  t:=clock_timestamp();
  if not found or r.state<>'open' or t<r.opened_at or t>=r.closes_at
     or p_buyer=r.seller_id or p_seller_account<>r.seller_account then
    return jsonb_build_object('outcome','unavailable');
  end if;
  if exists(select 1 from soldkicks_auction_direct.host_preparations p
      where p.round_id=r.round_id and p.buyer_a is null and p.buyer_b is null)
    and not exists(select 1 from soldkicks_auction_direct.host_preparations p
      join soldkicks_auction_direct.buyer_setup_consent setup on setup.round_id=p.round_id and setup.room_id=p.room_id
        and setup.account_id=p.seller_account and setup.buyer_id=p_buyer and setup.state='ready'
      where p.round_id=r.round_id and p.state='published' and p.room_id=r.room_id
        and p.seller_id=r.seller_id and p.seller_account=r.seller_account
        and soldkicks_auction_direct.lock_pilot_admission(r.seller_id,r.seller_account)
        and soldkicks_auction_direct.pilot_confirmed_actor(p_buyer)
        and soldkicks_auction_direct.pilot_roster_member(p.room_id,p.seller_id,p.seller_account,p.buyer_a,p.buyer_b,p_buyer)
        and public.soldkicks_auction_has_buyer_shipping(p.room_id,p.round_id,p_buyer,setup.consent_id) and setup.consent_id=p_consent and setup.customer_id=p_customer and setup.payment_method_id=p_method) then
      return jsonb_build_object('outcome','verification_required');
  end if;
  select * into a from soldkicks_auction_direct.entry_attempts where round_id=p_round and buyer_id=p_buyer;
  if found then
    if row(a.consent_id,a.seller_account,a.stripe_customer,a.stripe_method)
       is distinct from row(p_consent,p_seller_account,p_customer,p_method) then
      return jsonb_build_object('outcome','conflict');
    end if;
    if exists(select 1 from soldkicks_auction_direct.entry_evidence where round_id=p_round and buyer_id=p_buyer) then
      return jsonb_build_object('outcome','released');
    end if;
    if t>=a.replay_until then return jsonb_build_object('outcome','manual_review'); end if;
  else
    insert into soldkicks_auction_direct.entry_attempts(round_id,buyer_id,consent_id,seller_account,
      stripe_customer,stripe_method,started_at,replay_until)
      values(p_round,p_buyer,p_consent,p_seller_account,p_customer,p_method,t,least(t+interval '12 hours',r.closes_at))
      returning * into a;
  end if;
  return jsonb_build_object('outcome','reserved','attemptKey',a.attempt_key,'replayUntil',a.replay_until);
exception when unique_violation then return jsonb_build_object('outcome','conflict');
end;
$reserve$;

create or replace function public.soldkicks_auction_write_verified_bid(
  p_round uuid,p_buyer uuid,p_bid uuid,p_amount integer
) returns jsonb language plpgsql security definer set search_path='' as $bid$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  e soldkicks_auction_direct.entry_evidence%rowtype;
  a soldkicks_auction_direct.entry_attempts%rowtype;
  b soldkicks_auction_direct.accepted_bids%rowtype;
  t timestamptz;
  high integer;
begin
  if p_buyer is null or p_bid is null or p_amount is null or p_amount not between 50 and 1000000 then
    return jsonb_build_object('outcome','unavailable');
  end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round for update;
  t:=clock_timestamp();
  if not found or p_buyer=r.seller_id then return jsonb_build_object('outcome','unavailable'); end if;
  select * into b from soldkicks_auction_direct.accepted_bids where bid_id=p_bid;
  if found then
    if row(b.round_id,b.buyer_id,b.amount_cents) is distinct from row(p_round,p_buyer,p_amount) then
      return jsonb_build_object('outcome','conflict');
    end if;
    return jsonb_build_object('outcome','accepted','bidId',b.bid_id,'amountCents',b.amount_cents);
  end if;
  if r.state<>'open' or t<r.opened_at or t>=r.closes_at then return jsonb_build_object('outcome','unavailable'); end if;
  select * into a from soldkicks_auction_direct.entry_attempts where round_id=p_round and buyer_id=p_buyer;
  if not found or a.seller_account<>r.seller_account then return jsonb_build_object('outcome','verification_required'); end if;
  if exists(select 1 from soldkicks_auction_direct.host_preparations p
      where p.round_id=r.round_id and p.buyer_a is null and p.buyer_b is null)
    and not exists(select 1 from soldkicks_auction_direct.host_preparations p
      join soldkicks_auction_direct.buyer_setup_consent setup on setup.round_id=p.round_id and setup.room_id=p.room_id
        and setup.account_id=p.seller_account and setup.buyer_id=p_buyer and setup.state='ready'
      where p.round_id=r.round_id and p.state='published' and p.room_id=r.room_id
        and p.seller_id=r.seller_id and p.seller_account=r.seller_account
        and soldkicks_auction_direct.lock_pilot_admission(r.seller_id,r.seller_account)
        and soldkicks_auction_direct.pilot_confirmed_actor(p_buyer)
        and soldkicks_auction_direct.pilot_roster_member(p.room_id,p.seller_id,p.seller_account,p.buyer_a,p.buyer_b,p_buyer)
        and public.soldkicks_auction_has_buyer_shipping(p.room_id,p.round_id,p_buyer,setup.consent_id) and setup.consent_id=a.consent_id and setup.customer_id=a.stripe_customer and setup.payment_method_id=a.stripe_method) then
      return jsonb_build_object('outcome','verification_required');
  end if;
  select * into e from soldkicks_auction_direct.entry_evidence
    where round_id=p_round and buyer_id=p_buyer and consent_id=a.consent_id and seller_account=r.seller_account;
  if not found then return jsonb_build_object('outcome','verification_required'); end if;
  select max(amount_cents) into high from soldkicks_auction_direct.accepted_bids where round_id=p_round;
  if p_amount<coalesce(high+r.increment_cents,r.opening_cents) then
    return jsonb_build_object('outcome','not_a_raise');
  end if;
  insert into soldkicks_auction_direct.accepted_bids(bid_id,round_id,buyer_id,consent_id,amount_cents)
    values(p_bid,p_round,p_buyer,a.consent_id,p_amount);
  return jsonb_build_object('outcome','accepted','bidId',p_bid,'amountCents',p_amount);
exception when unique_violation then return jsonb_build_object('outcome','conflict');
end;
$bid$;

commit;
