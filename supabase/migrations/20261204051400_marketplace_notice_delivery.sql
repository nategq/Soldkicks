-- Nonsensitive, service-only transaction-notification receipts and UTC quota.
-- The notice key is a deterministic SHA-256 of kind, account ID, and event ID.
begin;
create table public.soldkicks_marketplace_notice_ledger (
  notice_key text primary key check (notice_key collate "C" ~ '^[0-9a-f]{64}$'),
  first_reserved_at timestamptz not null,
  accepted_at timestamptz
);
create table public.soldkicks_marketplace_notice_daily (
  utc_day date not null,
  notice_key text not null references public.soldkicks_marketplace_notice_ledger(notice_key) on delete cascade,
  primary key (utc_day,notice_key)
);
alter table public.soldkicks_marketplace_notice_ledger enable row level security;
alter table public.soldkicks_marketplace_notice_daily enable row level security;
revoke all on table public.soldkicks_marketplace_notice_ledger, public.soldkicks_marketplace_notice_daily from public, anon, authenticated, service_role;
grant select,insert on table public.soldkicks_marketplace_notice_ledger, public.soldkicks_marketplace_notice_daily to service_role;
grant update (accepted_at) on table public.soldkicks_marketplace_notice_ledger to service_role;

create function public.soldkicks_reserve_marketplace_notice(p_notice text)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_day date;
  v_created timestamptz;
  v_accepted timestamptz;
begin
  if p_notice is null or p_notice collate "C" !~ '^[0-9a-f]{64}$' then
    return 'expired';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(17082026,3);
  v_now := pg_catalog.clock_timestamp();
  v_day := (v_now at time zone 'UTC')::date;
  select first_reserved_at,accepted_at into v_created,v_accepted
    from public.soldkicks_marketplace_notice_ledger where notice_key=p_notice;
  if v_accepted is not null then return 'sent'; end if;
  -- Never send an ambiguous retry after Resend's 24-hour idempotency period.
  if v_created is not null and (v_created > v_now or v_created <= v_now - interval '20 hours') then
    return 'expired';
  end if;
  if exists (select 1 from public.soldkicks_marketplace_notice_daily where utc_day=v_day and notice_key=p_notice) then
    return 'reserved';
  end if;
  -- Count a retry on a new day again that day while preserving the original
  -- day’s tally; duplicate requests that day reuse the same provider key.
  if (select count(*) from public.soldkicks_marketplace_notice_daily where utc_day=v_day)>=20 then
    return 'limited';
  end if;
  if v_created is null then
    insert into public.soldkicks_marketplace_notice_ledger(notice_key,first_reserved_at) values(p_notice,v_now);
  end if;
  insert into public.soldkicks_marketplace_notice_daily(utc_day,notice_key) values(v_day,p_notice);
  return 'reserved';
end
$$;
revoke all on function public.soldkicks_reserve_marketplace_notice(text) from public,anon,authenticated;
grant execute on function public.soldkicks_reserve_marketplace_notice(text) to service_role;
-- Pending order notices survive transient provider errors and temporary quota
-- exhaustion. Payload and destinations are resolved from the protected order.
create table public.soldkicks_order_notice_retry (
  order_id uuid not null references public.orders(id) on delete cascade,
  kind text not null check (kind in ('purchase','shipping')),
  state text not null default 'pending' check (state in ('pending','complete')),
  attempts integer not null default 0 check (attempts>=0),
  created_at timestamptz not null default now(),
  next_attempt_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (order_id,kind)
);
create index soldkicks_order_notice_retry_due_idx on public.soldkicks_order_notice_retry (next_attempt_at) where state='pending';
alter table public.soldkicks_order_notice_retry enable row level security;
revoke all on table public.soldkicks_order_notice_retry from public, anon, authenticated, service_role;
grant select,insert on table public.soldkicks_order_notice_retry to service_role;
grant update (state,attempts,next_attempt_at,completed_at) on table public.soldkicks_order_notice_retry to service_role;
commit;
