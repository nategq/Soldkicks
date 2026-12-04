begin;

create table public.public_smartscan_rate(
  client_key text not null, bucket bigint not null, kind text not null,
  hits integer not null, primary key(client_key,bucket,kind)
);
create index public_smartscan_rate_bucket on public.public_smartscan_rate(bucket);
alter table public.public_smartscan_rate enable row level security;
revoke all on public.public_smartscan_rate from public,anon,authenticated;

create table public.public_smartscan_feedback_queue(
  scan_id uuid primary key,
  catalog_id uuid references public.sneaker_catalog(id) on delete set null,
  selected_catalog_id uuid references public.sneaker_catalog(id) on delete set null,
  proposed_model text check(char_length(proposed_model) between 1 and 100),
  proposed_style text check(char_length(proposed_style) between 1 and 64),
  action text not null check(action in ('approve','edit')),
  outcome text not null check(outcome in ('confirmed','queued')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);
alter table public.public_smartscan_feedback_queue enable row level security;
revoke all on public.public_smartscan_feedback_queue from public,anon,authenticated;
grant select,update on public.public_smartscan_feedback_queue to service_role;

-- Recognition signal only. No guest photo, submitted vector, model, rights,
-- MSRP or approval status can be written into the trusted catalog by this flow.
create table public.public_smartscan_match_signals(
  catalog_id uuid references public.sneaker_catalog(id) on delete cascade,
  client_key text not null,
  voted_on date not null,
  primary key(catalog_id,client_key,voted_on)
);
alter table public.public_smartscan_match_signals enable row level security;
revoke all on public.public_smartscan_match_signals from public,anon,authenticated;

create function public.public_smartscan_admit(p_client text,p_kind text)
returns boolean language plpgsql security definer set search_path='' as $$
declare current_bucket bigint:=floor(extract(epoch from clock_timestamp())/60);
declare bucket_count integer;
declare cap integer;
declare global_cap integer;
begin
  if p_client is null or p_client !~ '^[A-Za-z0-9_-]{43}$' or p_kind is null
    or p_kind not in ('lookup','feedback') then return false; end if;
  cap:=case when p_kind='lookup' then 24 else 6 end;
  global_cap:=case when p_kind='lookup' then 180 else 40 end;

  if random()<0.05 then
    delete from public.public_smartscan_rate where bucket<current_bucket-30;
  end if;
  insert into public.public_smartscan_rate as r values(p_client,current_bucket,p_kind,1)
    on conflict(client_key,bucket,kind) do update set hits=r.hits+1 where r.hits<cap returning hits into bucket_count;
  if bucket_count is null then return false; end if;

  insert into public.public_smartscan_rate as r values('global',current_bucket,p_kind,1)
    on conflict(client_key,bucket,kind) do update set hits=r.hits+1 where r.hits<global_cap returning hits into bucket_count;
  return bucket_count is not null;
end
$$;

create function public.public_smartscan_feedback(
  p_scan uuid,p_client text,p_action text,p_original uuid,p_exact boolean,p_selected uuid,p_model text,p_style text
) returns text language plpgsql security definer set search_path='' as $$
declare result text;
declare today date:=(clock_timestamp() at time zone 'UTC')::date;
begin
  if p_scan is null or p_client is null or p_client !~ '^[A-Za-z0-9_-]{43}$'
    or p_action is null or p_action not in ('approve','edit') then return null; end if;
  perform pg_advisory_xact_lock(112314001);
  select outcome into result from public.public_smartscan_feedback_queue where scan_id=p_scan;
  if result is not null then return result; end if;

  if p_original is not null and not exists(select 1 from public.sneaker_catalog where id=p_original and review_status='approved')
    then return null; end if;
  if p_selected is not null and not exists(select 1 from public.sneaker_catalog where id=p_selected and review_status='approved')
    then return null; end if;
  if p_action='approve' then
    if p_original is null or (p_selected is not null and p_selected<>p_original) or p_model is not null or p_style is not null
      then return null; end if;
    result:=case when p_exact is true then 'confirmed' else 'queued' end;
  else
    if p_selected is null and coalesce(char_length(btrim(p_model)),0)=0 and coalesce(char_length(btrim(p_style)),0)=0
      then return null; end if;
    result:='queued';
  end if;
  delete from public.public_smartscan_feedback_queue where coalesce(reviewed_at,created_at)<now()-interval '30 days';
  delete from public.public_smartscan_match_signals where voted_on<today-30;
  if result='queued' and (select count(*) from public.public_smartscan_feedback_queue where outcome='queued' and reviewed_at is null)>=300
    then return 'full'; end if;
  if result='confirmed' then
    insert into public.public_smartscan_match_signals values(p_original,p_client,today) on conflict do nothing;
    if not found then return result; end if;
  end if;
  insert into public.public_smartscan_feedback_queue(scan_id,catalog_id,selected_catalog_id,proposed_model,proposed_style,action,outcome)
    values(p_scan,p_original,p_selected,p_model,p_style,p_action,result);
  return result;
end
$$;

revoke all on function public.public_smartscan_admit(text,text),
  public.public_smartscan_feedback(uuid,text,text,uuid,boolean,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.public_smartscan_admit(text,text),
  public.public_smartscan_feedback(uuid,text,text,uuid,boolean,uuid,text,text)
  to service_role;
commit;
