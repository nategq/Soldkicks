begin;

-- One permit covers one JPEG and at most two provider POSTs, including retries.
-- No image, IP, recognition result, or Google request identifier is retained.
-- Retain only opaque quota records. Fail closed at the lifetime budget; no pruning.
create table public.public_smartscan_vision_lifetime(
  singleton boolean primary key check(singleton),
  permits integer not null check(permits between 1 and 3660)
);
alter table public.public_smartscan_vision_lifetime enable row level security;
create table public.public_smartscan_vision_daily(
  quota_day date not null,
  client_key text not null,
  hits integer not null check(hits between 1 and 10),
  primary key(quota_day,client_key)
);
create table public.public_smartscan_vision_permits(
  session_id uuid primary key,
  quota_day date not null,
  client_key text not null,
  frame_key text not null,
  unique(quota_day,client_key,frame_key)
);
alter table public.public_smartscan_vision_daily enable row level security;
alter table public.public_smartscan_vision_permits enable row level security;
revoke all on table public.public_smartscan_vision_lifetime, public.public_smartscan_vision_daily, public.public_smartscan_vision_permits
  from public,anon,authenticated,service_role;

create function public.public_smartscan_vision_admit(p_client text,p_session uuid,p_frame text)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  use_day date:=(clock_timestamp() at time zone 'UTC')::date;
begin
  if p_client is null or p_client !~ '^[A-Za-z0-9_-]{43}$'
    or p_frame is null or p_frame !~ '^[A-Za-z0-9_-]{43}$' or p_session is null
    then return false;
  end if;

  -- One atomic reservation: denied requests do not consume either counter.
  -- The shared daily row serializes reservations across all app instances.
  begin
    insert into public.public_smartscan_vision_lifetime as t values(true,1)
      on conflict(singleton) do update set permits=t.permits+1 where t.permits<3660;
    if not found then return false; end if;
    insert into public.public_smartscan_vision_daily as d values(use_day,'global',1)
      on conflict(quota_day,client_key) do update set hits=d.hits+1 where d.hits<10;
    if not found then raise sqlstate 'SK002' using message='SmartScan daily global limit'; end if;

    insert into public.public_smartscan_vision_daily as d values(use_day,p_client,1)
      on conflict(quota_day,client_key) do update set hits=d.hits+1 where d.hits<2;
    if not found then
      raise sqlstate 'SK002' using message='SmartScan daily client limit';
    end if;

    insert into public.public_smartscan_vision_permits values(p_session,use_day,p_client,p_frame)
      on conflict do nothing;
    if not found then
      raise sqlstate 'SK002' using message='SmartScan frame or session already reserved';
    end if;
  exception when sqlstate 'SK002' then
    return false;
  end;
  return true;
end
$$;

revoke all on function public.public_smartscan_vision_admit(text,uuid,text) from public,anon,authenticated;
grant execute on function public.public_smartscan_vision_admit(text,uuid,text) to service_role;

commit;
