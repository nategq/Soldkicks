begin;

-- Add the 24-hour slot without rebuilding the queue or resetting existing deliveries.
alter table public.dropwatch_email_jobs drop constraint dropwatch_email_jobs_kind_check;
alter table public.dropwatch_email_jobs add constraint dropwatch_email_jobs_kind_check
  check(kind in ('day-before','hour-before','launch-day'));

create or replace function public.dropwatch_claim_email_alerts()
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
      values ('day-before'::text,r.release_at-interval '24 hours',r.release_at-interval '23 hours'),
        ('hour-before'::text,r.release_at-interval '1 hour',r.release_at),
        ('launch-day'::text,coalesce(r.release_at,(r.release_date+time '09:00') at time zone 'America/New_York'),
          coalesce(r.release_at+interval '3 hours',(r.release_date+time '12:00') at time zone 'America/New_York'))
    ) k(kind,due,end_at)
    left join public.dropwatch_email_jobs j on j.subscription_id=s.id and j.kind=k.kind
    where s.confirmed_at is not null and s.removed_at is null and r.published and r.status='confirmed'
      and k.due<=now() and k.end_at>now()
      and (k.kind<>'day-before' or s.confirmed_at<=k.due)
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

notify pgrst,'reload schema';
commit;
