-- Additive, staged only. Apply after approving the ranking release and production recovery gate.
-- Rights: no direct access for public, anon, authenticated, or service_role.
begin;
create schema if not exists soldkicks_private;

create table soldkicks_private.home_seller_exposure_daily(
 day date primary key,
 impressions integer not null default 0 check(impressions>=0),
 listing_clicks integer not null default 0 check(listing_clicks>=0),
 storefront_visits integer not null default 0 check(storefront_visits>=0),
 check(impressions+listing_clicks+storefront_visits<=8000)
);
create table soldkicks_private.home_seller_exposure_dedup(
 day date not null, listing_id uuid not null, kind text not null check(kind in ('impression','listing_click','storefront_visit')),
 visitor_hash text not null check(length(visitor_hash)=43),
 primary key(day,listing_id,kind,visitor_hash)
);
create table soldkicks_private.home_seller_first_impression(
 seller_id uuid primary key references public.marketplace_profiles(id) on delete cascade,
 first_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_private.home_seller_exposure_daily enable row level security;
alter table soldkicks_private.home_seller_exposure_dedup enable row level security;
alter table soldkicks_private.home_seller_first_impression enable row level security;
revoke all on soldkicks_private.home_seller_exposure_daily,soldkicks_private.home_seller_exposure_dedup,
 soldkicks_private.home_seller_first_impression from public,anon,authenticated,service_role;

create function public.soldkicks_record_home_seller_exposure(p_day date,p_kind text,p_listing uuid,p_seller uuid,p_visitor_hash text)
returns boolean language plpgsql volatile security definer set search_path='' as $record$
declare actual_day date:=(statement_timestamp() at time zone 'utc')::date;
begin
 if p_day is distinct from actual_day or p_kind is null or p_kind not in ('impression','listing_click','storefront_visit')
  or p_visitor_hash is null or p_visitor_hash!~'^[A-Za-z0-9_-]{43}$' or p_listing is null or p_seller is null then return false; end if;
 if not exists(select 1 from public.sneaker_listings l where l.id=p_listing and l.seller_id=p_seller
    and l.is_official is false and l.status='active' and l.moderated_at is null) then return false; end if;
 insert into soldkicks_private.home_seller_exposure_daily(day) values(actual_day) on conflict do nothing;
 if found then
   delete from soldkicks_private.home_seller_exposure_dedup where day<actual_day-1;
   delete from soldkicks_private.home_seller_exposure_daily where day<actual_day-90;
 end if;
 perform 1 from soldkicks_private.home_seller_exposure_daily
  where day=actual_day and impressions+listing_clicks+storefront_visits<8000 for update;
 if not found then return false; end if;
 insert into soldkicks_private.home_seller_exposure_dedup(day,listing_id,kind,visitor_hash)
  values(actual_day,p_listing,p_kind,p_visitor_hash) on conflict do nothing;
 if not found then return false; end if;
 update soldkicks_private.home_seller_exposure_daily set
  impressions=impressions+(p_kind='impression')::int,
  listing_clicks=listing_clicks+(p_kind='listing_click')::int,
  storefront_visits=storefront_visits+(p_kind='storefront_visit')::int where day=actual_day;
 if p_kind='impression' then
   insert into soldkicks_private.home_seller_first_impression(seller_id) values(p_seller) on conflict do nothing;
 end if;
 return true;
end;
$record$;

create function public.soldkicks_admin_home_seller_exposure(p_featured uuid[])
returns jsonb language sql stable security definer set search_path='' as $report$
 with clock as(select (statement_timestamp() at time zone 'utc')::date today),
 registered as(
   select p.id from public.marketplace_profiles p
   where exists(select 1 from public.sneaker_listings l where l.seller_id=p.id and l.is_official is false)
     or ((p.stripe_account_id is not null or p.seller_verified is true)
        and not exists(select 1 from public.sneaker_listings o where o.seller_id=p.id and o.is_official is true))
 ),
 first_seen as (
   select count(*) count from soldkicks_private.home_seller_first_impression i,clock
    where i.seller_id=any(p_featured) and (i.first_at at time zone 'utc')::date >= clock.today-6
 ),
 events as(
   select coalesce(sum(d.impressions),0) impressions,coalesce(sum(d.listing_clicks),0) clicks,
     coalesce(sum(d.storefront_visits),0) visits,coalesce(bool_or(d.impressions+d.listing_clicks+d.storefront_visits=8000),false) capped
   from soldkicks_private.home_seller_exposure_daily d,clock where d.day between clock.today-6 and clock.today
 )
 select case when cardinality(p_featured)<=50 then jsonb_build_object(
   'registered',(select count(*) from registered),'newlyFeatured',(select count from first_seen),
   'impressions',events.impressions,'listingClicks',events.clicks,'storefrontVisits',events.visits,'capped',events.capped,
   'firstObservation',(select min(first_at) from soldkicks_private.home_seller_first_impression))
 else null end from events
$report$;
revoke all on function public.soldkicks_record_home_seller_exposure(date,text,uuid,uuid,text),
 public.soldkicks_admin_home_seller_exposure(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_record_home_seller_exposure(date,text,uuid,uuid,text),
 public.soldkicks_admin_home_seller_exposure(uuid[]) to service_role;
commit;
