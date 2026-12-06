begin;
create table if not exists public.dropwatch_packet_discovery_attempts(
  claim_day date primary key,
  lane text not null check(lane in ('snkrs','cached-stockx')),
  claimed_release uuid,
  finished boolean not null default false,
  evidence jsonb check(evidence is null or (jsonb_typeof(evidence)='array' and jsonb_array_length(evidence)<=32))
);
alter table public.dropwatch_packet_discovery_attempts enable row level security;
revoke all on public.dropwatch_packet_discovery_attempts from public,anon,authenticated;
grant select,insert,update on public.dropwatch_packet_discovery_attempts to service_role;

create or replace function public.dropwatch_claim_packet_discovery(day_requested date,end_requested date)
returns table(lane text,release_id uuid,brand text,sku text)
language plpgsql security invoker set search_path='' as $$
declare target record;
begin
  if day_requested is distinct from (now() at time zone 'America/New_York')::date
    or end_requested is distinct from day_requested+61 then return; end if;
  perform pg_advisory_xact_lock(741105307);
  if exists(select 1 from public.dropwatch_packet_discovery_attempts a
    where a.claim_day=day_requested or not a.finished or a.evidence is null) then return; end if;
  -- On Tuesdays prefer a known SKU to complement the independent SNKRS feed.
  if extract(isodow from day_requested)=2 then
    select r.id,r.brand,r.style_key into target
    from public.releases r
    where r.published and r.status='confirmed' and r.release_date>=day_requested and r.release_date<end_requested
      and (r.release_at is null or r.release_at>now()) and r.style_key ~ '^[A-Z0-9][A-Z0-9 ._/-]{2,63}$'
      and not exists(select 1 from public.dropwatch_packet_discovery_attempts a
        where a.claimed_release=r.id and a.claim_day>=day_requested-30)
    order by r.release_date,r.id limit 1;
    if found then
      insert into public.dropwatch_packet_discovery_attempts(claim_day,lane,claimed_release) values(day_requested,'cached-stockx',target.id);
      return query select 'cached-stockx'::text,target.id,target.brand,target.style_key;
      return;
    end if;
  end if;
  insert into public.dropwatch_packet_discovery_attempts(claim_day,lane) values(day_requested,'snkrs');
  return query select 'snkrs'::text,null::uuid,null::text,null::text;
end
$$;
create or replace function public.dropwatch_finish_packet_discovery(day_requested date,lane_name text,facts jsonb)
returns void language sql security invoker set search_path='' as $$
  update public.dropwatch_packet_discovery_attempts a
  set finished=true,evidence=case when jsonb_typeof(facts)='array' and octet_length(facts::text)<=18000 then facts end
  where a.claim_day=day_requested and a.lane=lane_name and not a.finished;
$$;
revoke all on function public.dropwatch_claim_packet_discovery(date,date),public.dropwatch_finish_packet_discovery(date,text,jsonb) from public,anon,authenticated;
grant execute on function public.dropwatch_claim_packet_discovery(date,date),public.dropwatch_finish_packet_discovery(date,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
