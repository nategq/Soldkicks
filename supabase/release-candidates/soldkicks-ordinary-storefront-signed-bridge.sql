-- Dormant protected storefront Sandbox bridge. Install only after an
-- independently verified Sandbox/Preview handoff. No runtime grants here.
begin;
do $install$
begin
  if current_setting('soldkicks.ordinary_storefront_bridge_install_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:signed-storefront-bridge-v1'
    or to_regclass('vault.decrypted_secrets') is null
    or to_regprocedure('extensions.hmac(bytea,bytea,text)') is null
  then raise exception 'Ordinary storefront Sandbox bridge dependencies are unavailable'; end if;
end;
$install$;

create table soldkicks_ordinary_auction_review.storefront_bridge_scope (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  preview_origin text not null check (preview_origin ~ '^https://soldkicks-[a-z0-9-]+-extra-a4a9[.]vercel[.]app$'),
  project_id text check (project_id = 'prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx'),
  deployment_id text check (deployment_id ~ '^dpl_[A-Za-z0-9]{16,100}$'),
  git_sha text check (git_sha ~ '^[a-f0-9]{40}$'),
  protection_evidence text,
  verified_at timestamptz,
  expires_at timestamptz,
  -- Only the authorized Sandbox operator may record the Vercel readback
  -- and signed-out probe. No end-user or app may assert protection.
  check (not enabled or (project_id is not null and deployment_id is not null and git_sha is not null
    and protection_evidence is not distinct from 'vercel_control_plane_and_signed_out_probe'
    and verified_at is not null and expires_at is not null
    and expires_at > verified_at and expires_at <= verified_at + interval '4 hours'))

);
create table soldkicks_ordinary_auction_review.storefront_bridge_nonces (
  nonce uuid primary key,
  actor uuid not null,
  consumed_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_ordinary_auction_review.storefront_bridge_scope enable row level security;
alter table soldkicks_ordinary_auction_review.storefront_bridge_nonces enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_bridge_scope,
  soldkicks_ordinary_auction_review.storefront_bridge_nonces from public, anon, authenticated, service_role;

-- Public discovery for the end user's existing signed Sandbox client; it
-- reads only a boolean matching the caller's exact deployed artifact.
create function public.ordinary_storefront_sandbox_attested_v1(
  p_origin text,p_project_id text,p_deployment_id text,p_git_sha text
) returns boolean language sql stable security definer set search_path = '' as $fn$
  select auth.uid() is not null and (auth.jwt()->>'role') is not distinct from 'authenticated'
    and exists (select 1 from auth.users u where u.id = auth.uid()
      and u.email_confirmed_at is not null and u.is_anonymous is false)
    and exists (select 1 from soldkicks_ordinary_auction_review.storefront_bridge_scope s
      where s.singleton and s.enabled and s.preview_origin = p_origin and s.project_id = p_project_id
        and s.deployment_id = p_deployment_id and s.git_sha = p_git_sha
        and s.verified_at <= statement_timestamp() and s.expires_at > statement_timestamp());
$fn$;
revoke all on function public.ordinary_storefront_sandbox_attested_v1(text,text,text,text)
  from public, anon, authenticated, service_role;

-- Public schema only for PostgREST discovery. A signed caller JWT is required,
-- but deliberately insufficient: require the protected server's independent
-- one-use proof of this exact actor, branch, origin, operation and payload.
-- No service-role bypass, no direct table privileges, no payment operation.
create function public.ordinary_storefront_sandbox_bridge_v1(
  p_operation text,p_origin text,p_deployment_id text,p_git_sha text,p_issued_at bigint,p_nonce uuid,
  p_starts_at text,p_duration integer,p_payload text,p_signature text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  actor uuid := auth.uid();
  binding public.ordinary_buy_now_sellers%rowtype;
  moment bigint := floor(extract(epoch from clock_timestamp()))::bigint;
  bridge_key text;
  key_count bigint;
  message text;
  expected bytea;
  provided bytea;
  mismatch integer := 0;
  previous_writer_scope text;
  listing uuid;
begin
  if actor is null or (auth.jwt()->>'role') is distinct from 'authenticated'
    or p_operation is null or p_operation not in ('binding','photo','create')
    or p_origin is null or p_origin !~ '^https://soldkicks-[a-z0-9-]+-extra-a4a9[.]vercel[.]app$'
    or p_issued_at is null or p_issued_at < moment - 60 or p_issued_at > moment + 5
    or p_nonce is null or p_payload is null or octet_length(p_payload) > 16384
    or p_starts_at is null or p_duration is null
    or p_signature is null or p_signature !~ '^[0-9a-f]{64}$'
    or not public.ordinary_storefront_sandbox_attested_v1(p_origin,
      'prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx',p_deployment_id,p_git_sha)
    then return null; end if;
  if p_operation = 'binding' then
    if p_starts_at <> '' or p_duration <> 0 or p_payload <> '' then return null; end if;
  elsif p_operation = 'photo' then
    if p_starts_at <> '' or p_duration <> 0 or length(p_payload) > 200
      or left(p_payload,length(actor::text)+1) <> (actor::text || '/')
      or substring(p_payload from length(actor::text)+2) !~ '^[A-Za-z0-9_-]+[.](jpg|png|webp)$'
      then return null; end if;
  elsif p_starts_at !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    or p_duration not between 30 and 604800 or p_payload = '' then return null; end if;

  select count(*),min(decrypted_secret) into key_count,bridge_key
    from vault.decrypted_secrets where name = 'soldkicks_ordinary_storefront_actor_hmac_v1';
  if key_count <> 1 or bridge_key is null or bridge_key !~ '^[0-9a-f]{64}$' then return null; end if;
  -- Earlier fields are all strictly formatted and cannot contain separators.
  -- The last field is exact UTF-8 JSON text, verified before parsing.
  message := concat_ws(chr(10),'soldkicks-ordinary-storefront-bridge-v1',
    'uorfkmptxsgwdkezacyc','soldkicks/ordinary-auction-review',actor::text,
    p_origin,'prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx',p_deployment_id,p_git_sha,
    p_operation,p_issued_at::text,p_nonce::text,p_starts_at,p_duration::text,p_payload);
  expected := extensions.hmac(convert_to(message,'UTF8'),decode(bridge_key,'hex'),'sha256');
  provided := decode(p_signature,'hex');
  for i in 0..31 loop
    mismatch := mismatch | (get_byte(expected,i) # get_byte(provided,i));
  end loop;
  if mismatch <> 0 then return null; end if;

  if not exists (select 1 from auth.users u where u.id = actor and u.email_confirmed_at is not null and u.is_anonymous is false)
    or public.marketplace_user_trade_restricted(actor) is distinct from false then return null; end if;
  select * into binding from public.ordinary_buy_now_sellers
    where user_id = actor and ready and not livemode and terms_version = '2026-12-12-direct-v1'
      and stripe_account_id is not null and stripe_account_id <> 'acct_1UhOA1LgC2aFSiLC';
  if not found then return null; end if;

  -- Recheck and lock the receipt before consuming the nonce or writing.
  -- A concurrent owner revocation cannot race the canonical listing write.
  perform 1 from soldkicks_ordinary_auction_review.storefront_bridge_scope s
    where s.singleton and s.enabled and s.preview_origin = p_origin
      and s.project_id = 'prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx'
      and s.deployment_id = p_deployment_id and s.git_sha = p_git_sha
      and s.verified_at <= clock_timestamp() and s.expires_at > clock_timestamp() for share;
  if not found then return null; end if;
  insert into soldkicks_ordinary_auction_review.storefront_bridge_nonces(nonce,actor)
    values (p_nonce,actor) on conflict (nonce) do nothing;
  if not found then return null; end if;
  if p_operation = 'binding' then
    return jsonb_build_object('user_id',binding.user_id,'stripe_account_id',binding.stripe_account_id,
      'terms_version',binding.terms_version,'livemode',false,'ready',true);
  elsif p_operation = 'photo' then
    return to_jsonb(exists(select 1 from storage.objects o where o.bucket_id = 'sneaker-photos' and o.name = p_payload));
  end if;

  previous_writer_scope := current_setting('soldkicks.ordinary_storefront_writer_scope',true);
  perform set_config('soldkicks.ordinary_storefront_writer_scope',
    'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-writer-v1',true);
  listing := soldkicks_ordinary_auction_review.create_scheduled_storefront_listing(
    p_payload::jsonb,p_starts_at::timestamptz,p_duration);
  perform set_config('soldkicks.ordinary_storefront_writer_scope',coalesce(previous_writer_scope,''),true);
  return to_jsonb(listing);
end;
$fn$;

revoke all on function public.ordinary_storefront_sandbox_bridge_v1(text,text,text,text,bigint,uuid,text,integer,text,text)
  from public, anon, authenticated, service_role;
commit;
