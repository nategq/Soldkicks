begin;
set local lock_timeout='5s';

create schema soldkicks_private;
revoke all on schema soldkicks_private from public, anon, authenticated;
create table soldkicks_private.signin_failures (
  account_id uuid primary key references auth.users(id) on delete cascade,
  started_at timestamptz not null,
  attempts integer not null check (attempts>0)
);
create index signin_failure_window on soldkicks_private.signin_failures(started_at);
create table soldkicks_private.account_support_events (
  id bigint generated always as identity primary key,
  account_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('password_reset_completed','failed_signin_threshold')),
  occurred_at timestamptz not null,
  window_started_at timestamptz not null,
  attempts integer constraint support_attempts check (
    (kind='password_reset_completed' and attempts is null)
    or (kind='failed_signin_threshold' and attempts is not null and attempts>=3)
  ),
  unique(account_id,kind,window_started_at)
);
create index account_support_event_time on soldkicks_private.account_support_events(occurred_at desc);
alter table soldkicks_private.signin_failures enable row level security;
alter table soldkicks_private.account_support_events enable row level security;

create function public.record_soldkicks_password_attempt(p_email text,p_success boolean) returns void
language plpgsql security definer set search_path='' as $$
declare
  target uuid;
  moment timestamptz:=clock_timestamp();
  bucket soldkicks_private.signin_failures;
begin
  if p_success is null or p_email is null or char_length(p_email)>254 then return; end if;
  select id into target from auth.users where email=lower(btrim(p_email)) limit 1;
  if target is null then return; end if;
  if p_success then
    delete from soldkicks_private.signin_failures where account_id=target;
    return;
  end if;
  delete from soldkicks_private.signin_failures where started_at<=moment-interval '30 minutes'
    and account_id=target;
  insert into soldkicks_private.signin_failures as counters(account_id,started_at,attempts) values(target,moment,1)
    on conflict(account_id) do update set attempts=counters.attempts+1 returning * into bucket;
  if bucket.attempts>=3 then
    insert into soldkicks_private.account_support_events(account_id,kind,occurred_at,window_started_at,attempts)
      values(target,'failed_signin_threshold',moment,bucket.started_at,bucket.attempts)
      on conflict(account_id,kind,window_started_at) do update set occurred_at=excluded.occurred_at,attempts=excluded.attempts;
  end if;
end $$;

create function public.record_soldkicks_password_reset(p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
declare moment timestamptz:=clock_timestamp();
begin
  if exists(select 1 from auth.users where id=p_user) then
    delete from soldkicks_private.signin_failures where account_id=p_user;
    insert into soldkicks_private.account_support_events(account_id,kind,occurred_at,window_started_at)
      values(p_user,'password_reset_completed',moment,moment);
  end if;
end $$;

create function public.soldkicks_account_support_feed() returns table(id text,kind text,username text,occurred_at timestamptz,attempts integer)
language plpgsql security definer set search_path='' as $$
begin
  delete from soldkicks_private.signin_failures where started_at<clock_timestamp()-interval '1 day';
  delete from soldkicks_private.account_support_events e where e.occurred_at<clock_timestamp()-interval '30 days';
  return query select e.id::text,e.kind,p.username,e.occurred_at,e.attempts
    from soldkicks_private.account_support_events e
    left join public.marketplace_profiles p on p.id=e.account_id
    where e.occurred_at>clock_timestamp()-interval '7 days'
    order by e.occurred_at desc,e.id desc limit 100;
end $$;

revoke execute on function public.record_soldkicks_password_attempt(text,boolean),
  public.record_soldkicks_password_reset(uuid),public.soldkicks_account_support_feed() from public,anon,authenticated;
grant execute on function public.record_soldkicks_password_attempt(text,boolean),
  public.record_soldkicks_password_reset(uuid),public.soldkicks_account_support_feed() to service_role;
commit;
