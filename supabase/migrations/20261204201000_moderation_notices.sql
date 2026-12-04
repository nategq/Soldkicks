begin;
set local lock_timeout='5s';

create table public.marketplace_moderation_notices (
  audit_id uuid primary key references public.marketplace_moderation_actions(id),
  user_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  kind text not null check(kind in ('hide_listing','force_end','warn_live','set_timed_restriction','suspend_live','ban_account')),
  reason text not null,
  restriction text check(restriction is null or restriction in ('live','trade','account')),
  duration text check(duration is null or duration in ('1h','24h','7d','1mo','1yr','permanent')),
  expires_at timestamptz,
  created_at timestamptz not null,
  delivery text not null default 'pending' check(delivery in ('pending','sent','skipped')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_until timestamptz,
  lease uuid
);
create index marketplace_moderation_notices_inbox on public.marketplace_moderation_notices(user_id,created_at desc,audit_id desc);
create index marketplace_moderation_notices_pending on public.marketplace_moderation_notices(next_attempt_at) where delivery='pending';
alter table public.marketplace_moderation_notices enable row level security;
revoke all on public.marketplace_moderation_notices from public,anon,authenticated,service_role;

create function public.queue_marketplace_moderation_notice() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  scope text;
  duration_code text;
  until_time timestamptz;
begin
  if new.target_user_id is null or new.target_user_id=new.actor_id or not exists
    (select 1 from public.marketplace_profiles p where p.id=new.target_user_id) then return new; end if;

  case new.action
    when 'hide_listing' then
      -- The same takedown machinery may close a bid without alleging a violation.
      if new.detail->>'action_kind'='admin_end_bid' then return new; end if;
    when 'force_end' then
      -- Rechecking Stream or retrying vendor termination must not repeat a notice.
      if new.detail->>'changed' is distinct from 'true' then return new; end if;
    when 'warn_live' then null;
    when 'set_timed_restriction' then
      scope:=new.detail->>'restriction';
      duration_code:=new.detail->>'duration';
      if new.detail->>'changed' is distinct from 'true' then return new; end if;
      if scope not in ('live','trade','account') or duration_code not in ('1h','24h','7d','1mo','1yr','permanent')
        or scope is null or duration_code is null then return new; end if;
      until_time:=nullif(new.detail->>'expiresAt','')::timestamptz;
    when 'suspend_live' then
      scope:='live'; duration_code:='permanent';
    when 'ban_account' then
      scope:='account'; duration_code:='permanent';
    else return new;
  end case;
  insert into public.marketplace_moderation_notices(audit_id,user_id,kind,reason,restriction,duration,expires_at,created_at)
    values(new.id,new.target_user_id,new.action,new.reason,scope,duration_code,until_time,new.created_at)
    on conflict(audit_id) do nothing;
  return new;
end $$;
revoke all on function public.queue_marketplace_moderation_notice() from public,anon,authenticated,service_role;
create trigger queue_marketplace_moderation_notice after insert on public.marketplace_moderation_actions
  for each row execute function public.queue_marketplace_moderation_notice();

create function public.my_marketplace_moderation_notices(p_offset integer default 0)
returns table(audit_id uuid,kind text,reason text,restriction text,duration text,expires_at timestamptz,created_at timestamptz)
language sql stable security definer set search_path='' as $$
  select n.audit_id,n.kind,n.reason,n.restriction,n.duration,n.expires_at,n.created_at
  from public.marketplace_moderation_notices n where n.user_id=(select auth.uid())
  order by n.created_at desc,n.audit_id desc limit 21 offset least(greatest(coalesce(p_offset,0),0),1000)
$$;
revoke all on function public.my_marketplace_moderation_notices(integer) from public,anon,authenticated,service_role;
grant execute on function public.my_marketplace_moderation_notices(integer) to authenticated;

create function public.claim_marketplace_moderation_notices()
returns table(audit_id uuid,user_id uuid,kind text,reason text,restriction text,duration text,expires_at timestamptz,lease uuid)
language sql security definer set search_path='' as $$
  with ready as (
    select n.audit_id from public.marketplace_moderation_notices n where n.delivery='pending'
      and n.next_attempt_at<=now() and (n.lease_until is null or n.lease_until<=now())
    order by n.next_attempt_at,n.audit_id limit 6 for update skip locked
  )
  update public.marketplace_moderation_notices n set lease=gen_random_uuid(),lease_until=now()+interval '90 seconds',
    attempts=n.attempts+1 from ready where ready.audit_id=n.audit_id
  returning n.audit_id,n.user_id,n.kind,n.reason,n.restriction,n.duration,n.expires_at,n.lease
$$;
create function public.finish_marketplace_moderation_notice(p_audit uuid,p_lease uuid,p_result text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_result not in ('sent','skipped','retry') or p_result is null then raise exception 'Invalid moderation mail result'; end if;
  update public.marketplace_moderation_notices n set
    delivery=case when p_result='retry' then n.delivery else p_result end,
    next_attempt_at=now()+make_interval(secs=>least(21600,15*(2^least(n.attempts,11))::integer)),lease=null,lease_until=null
  where n.audit_id=p_audit and n.delivery='pending' and n.lease=p_lease and n.lease_until>now();
  return found;
end $$;
revoke all on function public.claim_marketplace_moderation_notices(),public.finish_marketplace_moderation_notice(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.claim_marketplace_moderation_notices(),public.finish_marketplace_moderation_notice(uuid,uuid,text)
  to service_role;


-- Reuse the configured ten-second signed dispatcher. It usually makes no HTTP
-- call when no drops are due, so widen just the terminal due-work predicate.
-- Do not replace its Vault lookup, signature, request URL, secrets, or cadence.
do $dispatcher$
declare
  job bigint;
  current_command text;
  revised text;
begin
  if to_regclass('cron.job') is null then return; end if;
  execute 'select jobid,command from cron.job where jobname=$1'
    into job,current_command using 'soldkicks_storefront_scheduled_drops';
  if job is null then return; end if;
  if position('public.marketplace_moderation_notices' in current_command)>0 then return; end if;
  revised:=pg_catalog.regexp_replace(current_command,
    $pattern$(where\s+)(exists\s*\(\s*select\s+1\s+from\s+public\.storefront_drop_deliveries[^;]+\))\s*;\s*$$pattern$,
    $change$\1(\2 or exists (select 1 from public.marketplace_moderation_notices n
      where n.delivery='pending' and n.next_attempt_at<=now() and (n.lease_until is null or n.lease_until<=now())));$change$,'is');
  if revised=current_command then raise exception 'Configured SoldKicks drop dispatcher predicate was not recognized'; end if;
  execute 'select cron.alter_job($1,command:=$2)' using job,revised;
end $dispatcher$;

commit;
