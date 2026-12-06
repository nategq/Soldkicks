-- Rollback-only Sandbox rehearsal. Do not install in production or use this with Stripe.
-- Separate parent payment identity leaves existing order/session/intent uniqueness untouched.
create table public.official_bag_qa_holds (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  buyer_id uuid not null references auth.users(id),
  retry_key uuid not null,
  request_lines jsonb not null,
  expires_at timestamptz not null,
  released_at timestamptz,
  stripe_session_id text unique check (stripe_session_id is null),
  stripe_payment_intent_id text unique check (stripe_payment_intent_id is null),
  unique (buyer_id,retry_key)
);
create table public.official_bag_qa_lines (
  hold_id uuid not null references public.official_bag_qa_holds(id),
  listing_id uuid not null references public.sneaker_listings(id),
  quantity integer not null check (quantity between 1 and 20),
  unit_price_cents integer not null check (unit_price_cents >= 500),
  primary key (hold_id,listing_id)
);
alter table public.official_bag_qa_holds enable row level security;
alter table public.official_bag_qa_lines enable row level security;
revoke all on public.official_bag_qa_holds,public.official_bag_qa_lines from public,anon,authenticated,service_role;

create function public.reserve_official_bag_qa(p_buyer uuid,p_retry uuid,p_lines jsonb)
returns uuid language plpgsql security definer set search_path='' as $reserve$
declare
  hold public.official_bag_qa_holds;
  normalized jsonb;
  requested record;
  item public.sneaker_listings;
  stock public.official_inventory;
  owner_id uuid;
  total bigint:=0;
begin
  if p_retry is null or not exists (
    select 1 from auth.users where id=p_buyer and email_confirmed_at is not null
       and email ~ '^qa-bag-[a-z0-9-]+@soldkicks-sandbox[.]invalid$'
  ) then raise exception 'Use a confirmed synthetic buyer'; end if;
  if p_lines is null or jsonb_typeof(p_lines)<>'array' then raise exception 'Invalid bag'; end if;
  if jsonb_array_length(p_lines) not between 2 and 20 then raise exception 'Choose two to twenty different fixtures'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) j where
    jsonb_typeof(j) is distinct from 'object' or not (j ? 'listing_id' and j ? 'quantity')
      or jsonb_typeof(j->'quantity') is distinct from 'number'
      or (j->>'quantity') !~ '^(?:[1-9]|1[0-9]|20)$'
      or (j->>'listing_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    then raise exception 'Invalid bag line'; end if;
  if (select count(distinct (j->>'listing_id')::uuid) from jsonb_array_elements(p_lines) j)<>jsonb_array_length(p_lines)
    then raise exception 'Duplicate bag line'; end if;
  select jsonb_agg(jsonb_build_object('listing_id',(j->>'listing_id')::uuid,'quantity',(j->>'quantity')::int)
    order by (j->>'listing_id')::uuid) into normalized from jsonb_array_elements(p_lines) j;
  insert into public.official_bag_qa_holds(buyer_id,retry_key,request_lines,expires_at)
    values(p_buyer,p_retry,normalized,clock_timestamp()+interval '55 minutes')
    on conflict (buyer_id,retry_key) do nothing returning * into hold;
  if hold.id is null then
    select * into strict hold from public.official_bag_qa_holds where buyer_id=p_buyer and retry_key=p_retry for update;
    if hold.request_lines is distinct from normalized or hold.released_at is not null or hold.expires_at<=clock_timestamp()
      then raise exception 'Start a new hold'; end if;
    return hold.id;
  end if;
  for requested in select * from jsonb_to_recordset(normalized) j(listing_id uuid,quantity int) order by listing_id loop
    -- Same acquisition order as the existing single-pair checkout: listing then stock.
    select * into item from public.sneaker_listings where id=requested.listing_id for update;
    if not found or not item.is_official or item.is_dropship or item.seller_id=p_buyer or
       item.listing_type<>'buy_now' or item.status<>'active' or item.moderated_at is not null
       or item.style_code_sku !~ '^QA-BAG-[A-Z0-9-]+$'
       or not exists (select 1 from auth.users where id=item.seller_id
         and email ~ '^qa-bag-[a-z0-9-]+@soldkicks-sandbox[.]invalid$')
      then raise exception 'Fixture unavailable'; end if;
    if owner_id is not null and owner_id<>item.seller_id then raise exception 'Mixed fixture owners'; end if;
    owner_id:=item.seller_id;
    select * into stock from public.official_inventory where listing_id=item.id for update;
    if not found or not stock.enabled or stock.supplier_id is not null or stock.available_units<requested.quantity
      then raise exception 'Fixture stock unavailable'; end if;
    total:=total+item.price_cents::bigint*requested.quantity;
    if total>1000000 then raise exception 'Bag exceeds the rehearsal cap'; end if;
    insert into public.official_bag_qa_lines(hold_id,listing_id,quantity,unit_price_cents)
      values(hold.id,item.id,requested.quantity,item.price_cents);
    update public.official_inventory set available_units=available_units-requested.quantity where listing_id=item.id;
    if stock.available_units=requested.quantity then
      update public.sneaker_listings set status='queued' where id=item.id;
    end if;
  end loop;
  return hold.id;
end $reserve$;

create function public.release_expired_official_bag_qa(p_buyer uuid,p_hold uuid)
returns boolean language plpgsql security definer set search_path='' as $release$
declare
  hold public.official_bag_qa_holds;
  line public.official_bag_qa_lines;
  may_publish boolean;
begin
  select * into hold from public.official_bag_qa_holds where id=p_hold and buyer_id=p_buyer for update;
  if not found then raise exception 'Unknown hold'; end if;
  if hold.released_at is not null then return false; end if;
  if hold.expires_at>clock_timestamp() or hold.stripe_session_id is not null or hold.stripe_payment_intent_id is not null
    then raise exception 'Hold is not safely expired'; end if;
  for line in select * from public.official_bag_qa_lines where hold_id=hold.id order by listing_id loop
    perform 1 from public.sneaker_listings where id=line.listing_id for update;
    update public.official_inventory set available_units=available_units+line.quantity
      where listing_id=line.listing_id returning enabled into may_publish;
    if not found then raise exception 'Missing held inventory'; end if;
    if may_publish then update public.sneaker_listings set status='active'
      where id=line.listing_id and status='queued' and moderated_at is null; end if;
  end loop;
  update public.official_bag_qa_holds set released_at=clock_timestamp() where id=hold.id;
  return true;
end $release$;

revoke all on function public.reserve_official_bag_qa(uuid,uuid,jsonb),public.release_expired_official_bag_qa(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.reserve_official_bag_qa(uuid,uuid,jsonb),public.release_expired_official_bag_qa(uuid,uuid)
  to service_role;
