-- Dormant Sandbox operator candidate; apply only in a disposable fixture.
-- No WEB/SQL role grants or initial owner binding are installed here.
begin;
alter table soldkicks_ordinary_beta_review.controls
  add column policy_version bigint not null default 0;

create table soldkicks_ordinary_beta_review.policy_owner (
  only_one boolean primary key default true check(only_one),
  user_id uuid not null references auth.users(id)
);
create table soldkicks_ordinary_beta_review.policy_audit (
  request_id uuid primary key,
  actor_id uuid not null,
  reason text not null check(reason in ('operator_pause','risk_review','verified_limit_update')),
  old_version bigint not null,
  before_limits jsonb not null,
  after_limits jsonb not null,
  recorded_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_ordinary_beta_review.policy_owner enable row level security;
alter table soldkicks_ordinary_beta_review.policy_audit enable row level security;
revoke all on soldkicks_ordinary_beta_review.policy_owner,soldkicks_ordinary_beta_review.policy_audit
  from public, anon, authenticated, service_role;

-- A future isolated owner runner may have EXECUTE only; it must already have
-- verified the signed session. No actor ID is accepted from the client. This
-- narrow function exists so the owner runner never needs direct table writes
-- or a way to change live intake; each change pauses Sandbox intake.
create function soldkicks_ordinary_beta_review.pause_and_set_limits(
  p_request uuid,p_expected_version bigint,p_sellers integer,p_order_cents integer,
  p_total_cents integer,p_reason text
) returns bigint language plpgsql security definer set search_path='' as $fn$
declare
  actor uuid:=auth.uid();
  current_limits soldkicks_ordinary_beta_review.controls%rowtype;
  prior soldkicks_ordinary_beta_review.policy_audit%rowtype;
  requested jsonb;
begin
  if actor is null or not exists (
    select 1 from soldkicks_ordinary_beta_review.policy_owner o join auth.users u on u.id=o.user_id
    where o.only_one and o.user_id=actor and u.email_confirmed_at is not null and u.is_anonymous is false
  ) then raise exception 'Owner settings unavailable' using errcode='42501'; end if;
  if p_request is null or p_expected_version is null or p_expected_version<0 or
    p_sellers is null or p_sellers not between 1 and 3 or
    p_order_cents is null or p_order_cents not between 500 and 25000 or
    p_total_cents is null or p_total_cents not between p_order_cents and 75000 or
    p_reason is null or p_reason not in ('operator_pause','risk_review','verified_limit_update')
    then raise exception 'Invalid Buy Now beta policy'; end if;

  select * into current_limits from soldkicks_ordinary_beta_review.controls where not livemode for update;
  if not found then raise exception 'Buy Now beta policy unavailable'; end if;
  requested:=jsonb_build_object('sellers',p_sellers,'order_cents',p_order_cents,
    'total_cents',p_total_cents,'per_seller',1,'intake_open',false);
  select * into prior from soldkicks_ordinary_beta_review.policy_audit where request_id=p_request;
  if found then
    if prior.actor_id=actor and prior.old_version=p_expected_version and
      prior.reason=p_reason and prior.after_limits=requested then return prior.old_version+1; end if;
    raise exception 'Conflicting Buy Now beta policy request';
  end if;
  if current_limits.policy_version<>p_expected_version then raise exception 'Stale Buy Now beta policy'; end if;

  update soldkicks_ordinary_beta_review.controls set
    intake_open=false, max_sellers=p_sellers,max_order_cents=p_order_cents,max_platform_open_cents=p_total_cents,
    policy_version=policy_version+1,revision=revision+1
    where not livemode;
  insert into soldkicks_ordinary_beta_review.policy_audit(request_id,actor_id,reason,old_version,before_limits,after_limits)
    values(p_request,actor,p_reason,p_expected_version,jsonb_build_object('sellers',current_limits.max_sellers,
      'order_cents',current_limits.max_order_cents,'total_cents',current_limits.max_platform_open_cents,
      'per_seller',current_limits.max_seller_open,'intake_open',current_limits.intake_open),requested);
  return p_expected_version+1;
end
$fn$;
revoke all on function soldkicks_ordinary_beta_review.pause_and_set_limits(uuid,bigint,integer,integer,integer,text)
  from public, anon, authenticated, service_role;
commit;
