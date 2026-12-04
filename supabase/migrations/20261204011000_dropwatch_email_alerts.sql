begin;
create table public.dropwatch_email_subscriptions (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.releases(id) on delete cascade,
  email text not null check(length(email)<=254),
  zip text check(zip is null or zip ~ '^[0-9]{5}$'),
  requester_key text not null,
  created_at timestamptz not null default now(),
  confirmation_requested_at timestamptz not null default now(),
  confirmation_sent_at timestamptz,
  confirmed_at timestamptz,
  removed_at timestamptz,
  unique(release_id,email)
);
create table public.dropwatch_email_jobs (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.dropwatch_email_subscriptions(id) on delete cascade,
  kind text not null check(kind in ('hour-before','launch-day')),
  attempts integer not null default 0 check(attempts between 0 and 3),
  lease_until timestamptz not null default now(),
  sent_at timestamptz,
  unique(subscription_id,kind)
);
create index dropwatch_email_jobs_pending on public.dropwatch_email_jobs(lease_until) where sent_at is null;
create table public.dropwatch_email_daily_budget (
  day date primary key,
  confirmations integer not null default 0 check(confirmations between 0 and 20),
  alerts integer not null default 0 check(alerts between 0 and 50)
);
alter table public.dropwatch_email_subscriptions enable row level security;
alter table public.dropwatch_email_jobs enable row level security;
alter table public.dropwatch_email_daily_budget enable row level security;
revoke all on public.dropwatch_email_subscriptions,public.dropwatch_email_jobs,public.dropwatch_email_daily_budget from public,anon,authenticated;
grant select,insert,update,delete on public.dropwatch_email_subscriptions,public.dropwatch_email_jobs,public.dropwatch_email_daily_budget to service_role;

-- Return no information about suppressed or already subscribed addresses.
create function public.dropwatch_request_email(p_release uuid,p_email text,p_zip text,p_requester text) returns uuid
language plpgsql security invoker set search_path='' as $$
declare d date := (now() at time zone 'UTC')::date;
declare answer uuid;
begin
  if p_release is null or p_email is null or length(p_email)>254 or p_requester !~ '^[a-f0-9]{64}$'
    or (p_zip is not null and p_zip !~ '^[0-9]{5}$') then return null; end if;
  if not exists(select 1 from public.releases r where r.id=p_release and r.published
      and (r.release_date is null or r.release_date >= (now() at time zone 'America/New_York')::date)
      and (r.release_at is null or r.release_at>now())) then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(839531791);
  if (select count(*) from public.dropwatch_email_subscriptions s
      where s.requester_key=p_requester and s.confirmation_requested_at>=now()-interval '1 day')>=5 then return null; end if;
  insert into public.dropwatch_email_daily_budget(day) values(d) on conflict do nothing;
  if (select confirmations from public.dropwatch_email_daily_budget where day=d)>=20 then return null; end if;
  insert into public.dropwatch_email_subscriptions as s(release_id,email,zip,requester_key)
    values(p_release,p_email,p_zip,p_requester)
    on conflict(release_id,email) do update set zip=excluded.zip,requester_key=excluded.requester_key,confirmation_requested_at=now()
      where s.confirmed_at is null and s.removed_at is null and s.confirmation_requested_at<now()-interval '12 hours'
    returning id into answer;
  if answer is not null then update public.dropwatch_email_daily_budget set confirmations=confirmations+1 where day=d; end if;
  return answer;
end;
$$;

create function public.dropwatch_claim_email_alerts()
returns table(job_id uuid,subscription_id uuid,kind text,email text,zip text,release_id uuid,brand text,model_name text,
  style_code_sku text,source_url text,release_at timestamptz,release_date date)
language plpgsql security invoker set search_path='' as $$
declare d date := (now() at time zone 'UTC')::date;
declare batch_size integer;
declare n integer:=0;
declare next_row record;
begin
  perform pg_catalog.pg_advisory_xact_lock(839531791);
  delete from public.dropwatch_email_subscriptions s where s.confirmed_at is null and s.created_at<now()-interval '7 days';
  delete from public.dropwatch_email_subscriptions s using public.releases r
    where r.id=s.release_id and r.release_date<(now() at time zone 'America/New_York')::date-30;
  delete from public.dropwatch_email_daily_budget b where b.day<d-45;
  insert into public.dropwatch_email_daily_budget(day) values(d) on conflict do nothing;
  select least(8,50-alerts) into batch_size from public.dropwatch_email_daily_budget where day=d;
  if batch_size<=0 then return; end if;
  for next_row in
    select s.id as sub_id,k.kind
    from public.dropwatch_email_subscriptions s join public.releases r on r.id=s.release_id
    cross join lateral (
      values ('hour-before'::text,r.release_at-interval '1 hour',r.release_at),
        ('launch-day'::text,coalesce(r.release_at,(r.release_date+time '09:00') at time zone 'America/New_York'),
          coalesce(r.release_at+interval '3 hours',(r.release_date+time '12:00') at time zone 'America/New_York'))
    ) k(kind,due,end_at)
    left join public.dropwatch_email_jobs j on j.subscription_id=s.id and j.kind=k.kind
    where s.confirmed_at is not null and s.removed_at is null and r.published and r.status='confirmed'
      and k.due<=now() and k.end_at>now()
      and (j.id is null or (j.sent_at is null and j.attempts<3 and j.lease_until<=now()))
    order by k.due,s.id limit batch_size
  loop
    insert into public.dropwatch_email_jobs as je(subscription_id,kind,attempts,lease_until)
      values(next_row.sub_id,next_row.kind,1,now()+interval '5 minutes')
      on conflict on constraint dropwatch_email_jobs_subscription_id_kind_key do update
        set attempts=je.attempts+1,lease_until=now()+interval '5 minutes'
      returning id into job_id;
    return query select job_id,s.id,next_row.kind,s.email,s.zip,r.id,r.brand,r.model_name,r.style_code_sku,r.source_url,r.release_at,r.release_date
      from public.dropwatch_email_subscriptions s join public.releases r on r.id=s.release_id
      where s.id=next_row.sub_id;
    n:=n+1;
  end loop;
  update public.dropwatch_email_daily_budget set alerts=alerts+n where day=d;
end;
$$;

revoke all on function public.dropwatch_request_email(uuid,text,text,text),public.dropwatch_claim_email_alerts() from public,anon,authenticated;
grant execute on function public.dropwatch_request_email(uuid,text,text,text),public.dropwatch_claim_email_alerts() to service_role;
notify pgrst,'reload schema';
commit;
