-- Additive and inert. The owner must independently review the terms, provider
-- paid project, billing/spend cap, and test checklist before opening anything.
begin;
create schema soldkicks_smartscan_paid;
revoke all on schema soldkicks_smartscan_paid from public,anon,authenticated,service_role;
create table soldkicks_smartscan_paid.control (
  singleton boolean primary key check(singleton),
  enabled boolean not null default false
);
insert into soldkicks_smartscan_paid.control(singleton) values(true);
create table soldkicks_smartscan_paid.eligible_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reviewed_at timestamptz not null,
  expires_at timestamptz not null check(expires_at>reviewed_at and expires_at<=reviewed_at+interval '30 days')
);
create table soldkicks_smartscan_paid.permits (
  session_id uuid primary key,
  ip_key text not null check(ip_key~'^[A-Za-z0-9_-]{43}$'),
  reserved_at timestamptz not null,
  usd_cents integer not null default 1 check(usd_cents=1)
);
create index smartscan_paid_permits_reserved_idx on soldkicks_smartscan_paid.permits(reserved_at);
create index smartscan_paid_permits_ip_idx on soldkicks_smartscan_paid.permits(ip_key,reserved_at);
alter table soldkicks_smartscan_paid.control enable row level security;
alter table soldkicks_smartscan_paid.eligible_users enable row level security;
alter table soldkicks_smartscan_paid.permits enable row level security;
revoke all on all tables in schema soldkicks_smartscan_paid from public,anon,authenticated,service_role;

create function public.soldkicks_smartscan_paid_eligible(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists (
  select 1 from soldkicks_smartscan_paid.control c
  cross join soldkicks_smartscan_paid.eligible_users u
  join public.marketplace_profiles p on p.id=u.user_id
  join auth.users a on a.id=u.user_id
  where c.singleton and c.enabled and u.user_id=p_user and u.reviewed_at<=statement_timestamp()
    and u.expires_at>statement_timestamp() and p.seller_verified and p.stripe_account_country='US'
    and a.email_confirmed_at is not null and not a.is_anonymous
 );
$$;

create function public.soldkicks_smartscan_reserve_paid_vision(p_user uuid,p_ip text,p_session uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  now_at timestamptz;
  day_at timestamptz;
  month_at timestamptz;
begin
  if p_user is null or p_ip is null or p_ip!~'^[A-Za-z0-9_-]{43}$' or p_session is null then return false; end if;
  -- Serialize admission across serverless instances; only one reserve may
  -- observe the last available slot. The DB control is an emergency kill switch.
  perform pg_advisory_xact_lock(192188827,9680427);
  perform 1 from soldkicks_smartscan_paid.control where singleton and enabled for share;
  if not found or not public.soldkicks_smartscan_paid_eligible(p_user) then return false; end if;
  now_at:=clock_timestamp();
  day_at:=date_trunc('day',now_at,'America/Los_Angeles');
  month_at:=date_trunc('month',now_at,'America/Los_Angeles');
  if exists(select 1 from soldkicks_smartscan_paid.permits where session_id=p_session)
    or (select count(*) from soldkicks_smartscan_paid.permits where ip_key=p_ip and reserved_at>now_at-interval '1 hour')>=3
    or (select coalesce(sum(usd_cents),0) from soldkicks_smartscan_paid.permits where reserved_at>=least(day_at,now_at-interval '24 hours'))>=100
    or (select coalesce(sum(usd_cents),0) from soldkicks_smartscan_paid.permits where reserved_at>=least(month_at,now_at-interval '31 days'))>=1000
  then return false; end if;
  insert into soldkicks_smartscan_paid.permits(session_id,ip_key,reserved_at) values(p_session,p_ip,now_at);
  return true;
end;
$$;
revoke all on function public.soldkicks_smartscan_paid_eligible(uuid),public.soldkicks_smartscan_reserve_paid_vision(uuid,text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_smartscan_paid_eligible(uuid),public.soldkicks_smartscan_reserve_paid_vision(uuid,text,uuid) to service_role;
commit;
