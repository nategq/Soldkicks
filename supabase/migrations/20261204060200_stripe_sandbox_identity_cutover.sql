-- Staging this migration does not change Stripe mode or any customer profile.
-- One-time tool for a pre-launch database, not a recurring mode switch.
begin;

create schema soldkicks_stripe_cutover_private;
revoke all on schema soldkicks_stripe_cutover_private from public, anon, authenticated, service_role;

create table soldkicks_stripe_cutover_private.completed (
  singleton boolean primary key check (singleton),
  cutover_at timestamptz not null default clock_timestamp(),
  archived_profiles bigint not null check (archived_profiles >= 0)
);

create table soldkicks_stripe_cutover_private.sandbox_profiles (
  profile_id uuid primary key references public.marketplace_profiles(id) on delete cascade,
  stripe_customer_id text,
  stripe_account_id text,
  has_payment_method boolean not null,
  seller_verified boolean not null,
  check (stripe_customer_id is not null or stripe_account_id is not null)
);

alter table soldkicks_stripe_cutover_private.completed enable row level security;
alter table soldkicks_stripe_cutover_private.sandbox_profiles enable row level security;
revoke all on table soldkicks_stripe_cutover_private.completed,
  soldkicks_stripe_cutover_private.sandbox_profiles from public, anon, authenticated, service_role;

create function public.prepare_stripe_live_profile_cutover(
  p_verified_sandbox_customer_ids text[],
  p_verified_sandbox_connect_ids text[],
  p_apply boolean default false
) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  actual_customers text[];
  actual_accounts text[];
  expected_customers text[];
  expected_accounts text[];
  affected bigint;
  archived bigint;
  cleared bigint;
begin
  if p_verified_sandbox_customer_ids is null or p_verified_sandbox_connect_ids is null
     or exists (select from unnest(p_verified_sandbox_customer_ids) as ids(id) where id is null or id !~ '^cus_[A-Za-z0-9]+$')
     or exists (select from unnest(p_verified_sandbox_connect_ids) as ids(id) where id is null or id !~ '^acct_[A-Za-z0-9]+$') then
    raise exception 'Provide complete, independently verified sandbox ID arrays, including empty arrays where appropriate';
  end if;

  -- Fail rather than queue behind activity. The executor still needs to stop and drain old
  -- app invocations before cutover; a transaction cannot lock Stripe or Vercel.
  lock table soldkicks_stripe_cutover_private.completed, public.marketplace_profiles,
    public.orders, public.live_streams, public.sneaker_listings
    in share row exclusive mode nowait;

  if exists (select from soldkicks_stripe_cutover_private.completed) then
    raise exception 'Stripe profile identity cutover already completed; repeat execution is forbidden';
  end if;
  if exists (select from public.orders where status not in ('expired','delivered'))
     or exists (select from public.live_streams where status in ('preparing','live'))
     or exists (select from public.sneaker_listings where status in ('active','queued')) then
    raise exception 'Resolve all open orders, rooms and listings before switching environments';
  end if;
  if exists (select from public.marketplace_profiles
      where (has_payment_method and stripe_customer_id is null) or (seller_verified and stripe_account_id is null)) then
    raise exception 'Stripe profile verification flags lack corresponding IDs; investigate before switching';
  end if;

  select coalesce(array_agg(stripe_customer_id order by stripe_customer_id), '{}'::text[])
    into actual_customers from public.marketplace_profiles where stripe_customer_id is not null;
  select coalesce(array_agg(stripe_account_id order by stripe_account_id), '{}'::text[])
    into actual_accounts from public.marketplace_profiles where stripe_account_id is not null;
  select coalesce(array_agg(id order by id), '{}'::text[])
    into expected_customers from unnest(p_verified_sandbox_customer_ids) as ids(id);
  select coalesce(array_agg(id order by id), '{}'::text[])
    into expected_accounts from unnest(p_verified_sandbox_connect_ids) as ids(id);
  if actual_customers <> expected_customers or actual_accounts <> expected_accounts then
    raise exception 'Stored Stripe IDs do not exactly match the verified sandbox inventory';
  end if;

  select count(*) into affected from public.marketplace_profiles
    where stripe_customer_id is not null or stripe_account_id is not null;
  if p_apply is distinct from true then
    return jsonb_build_object('dry_run',true,'profiles',affected,
      'customer_ids',cardinality(actual_customers),'connect_ids',cardinality(actual_accounts));
  end if;

  insert into soldkicks_stripe_cutover_private.sandbox_profiles
    (profile_id,stripe_customer_id,stripe_account_id,has_payment_method,seller_verified)
    select id,stripe_customer_id,stripe_account_id,has_payment_method,seller_verified
    from public.marketplace_profiles where stripe_customer_id is not null or stripe_account_id is not null;
  get diagnostics archived = row_count;

  update public.marketplace_profiles
    set stripe_customer_id=null,stripe_account_id=null,has_payment_method=false,seller_verified=false
    where stripe_customer_id is not null or stripe_account_id is not null;
  get diagnostics cleared = row_count;

  if archived <> affected or cleared <> affected then
    raise exception 'Stripe profile snapshot count disagrees with the cleared row count';
  end if;

  insert into soldkicks_stripe_cutover_private.completed(singleton,archived_profiles) values(true,archived);
  return jsonb_build_object('dry_run',false,'profiles',archived,
    'customer_ids',cardinality(actual_customers),'connect_ids',cardinality(actual_accounts));
end;
$$;
revoke all on function public.prepare_stripe_live_profile_cutover(text[],text[],boolean) from public, anon, authenticated, service_role;
grant execute on function public.prepare_stripe_live_profile_cutover(text[],text[],boolean) to service_role;

commit;
