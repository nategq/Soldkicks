begin;
create table if not exists public.dropwatch_kicksdb_discovery_attempts(
  claim_day date primary key,
  quota_month text not null,
  claimed_release uuid not null,
  used integer,
  finished boolean not null default false,
  fact jsonb
);
alter table public.dropwatch_kicksdb_discovery_attempts enable row level security;
revoke all on public.dropwatch_kicksdb_discovery_attempts from public,anon,authenticated;
grant select,insert,update on public.dropwatch_kicksdb_discovery_attempts to service_role;

create or replace function public.dropwatch_claim_kicksdb_discovery(day_requested date,end_requested date,utc_month text)
returns table(release_id uuid,brand text,sku text) language plpgsql security invoker set search_path='' as $$
begin
  if day_requested is distinct from (now() at time zone 'America/New_York')::date
    or end_requested is distinct from day_requested+61
    or utc_month is distinct from to_char(now() at time zone 'UTC','YYYY-MM') then return; end if;
  perform pg_advisory_xact_lock(741105306);
  if exists(select 1 from public.dropwatch_kicksdb_discovery_attempts a where a.claim_day=day_requested
    or not a.finished or a.used is null or (a.claim_day>=day_requested-31 and a.used>=960)) then return; end if;
  return query with candidate as (
    select r.id,r.brand,r.style_key
    from public.releases r
    where r.published and r.status='confirmed' and r.release_date>=day_requested and r.release_date<end_requested
      and (r.release_at is null or r.release_at>now())
      and r.style_key ~ '^[A-Z0-9][A-Z0-9 ._/-]{2,63}$'
      and not exists(select 1 from public.dropwatch_kicksdb_discovery_attempts a
        where a.claimed_release=r.id and a.claim_day>=day_requested-30)
    order by r.release_date,r.id limit 1
  ), saved as (
    insert into public.dropwatch_kicksdb_discovery_attempts(claim_day,quota_month,claimed_release)
    select day_requested,utc_month,id from candidate returning claimed_release
  )
  select c.id,c.brand,c.style_key from candidate c join saved s on s.claimed_release=c.id;
end
$$;

create or replace function public.dropwatch_finish_kicksdb_discovery(day_requested date,claimed_release uuid,requests_used integer,fact jsonb)
returns void language sql security invoker set search_path='' as $$
  update public.dropwatch_kicksdb_discovery_attempts a
  set finished=true,used=case when requests_used>=0 then requests_used end,
    fact=case when requests_used between 0 and 959 and jsonb_typeof(fact)='object' then
      jsonb_build_object('sku',left(fact->>'sku',64),'title',left(fact->>'title',160),
        'colorway',left(fact->>'colorway',160),'source_url',left(fact->>'source_url',180))
      end
  where a.claim_day=day_requested and a.claimed_release=$2 and not a.finished;
$$;
revoke all on function public.dropwatch_claim_kicksdb_discovery(date,date,text), public.dropwatch_finish_kicksdb_discovery(date,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.dropwatch_claim_kicksdb_discovery(date,date,text), public.dropwatch_finish_kicksdb_discovery(date,uuid,integer,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
