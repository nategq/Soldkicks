-- Isolated Sandbox only. Applies after intent-binding and capture-evidence,
-- and requires the existing protected storefront Bridge attestation.
begin;
do $install$
begin
  if current_setting('soldkicks.ordinary_storefront_confirm_install_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-confirm-v1'
    or to_regclass('soldkicks_ordinary_auction_review.storefront_bridge_scope') is null
  then raise exception 'Ordinary storefront Sandbox confirmation installation denied'; end if;
end;
$install$;

create table soldkicks_ordinary_auction_review.storefront_confirmations (
  claim_id uuid primary key references soldkicks_ordinary_auction_review.storefront_prepared_intents(claim_id),
  confirm_key text not null unique,
  reserved_at timestamptz not null,
  retry_until timestamptz not null,
  check (retry_until > reserved_at and retry_until <= reserved_at + interval '10 hours')
);
alter table soldkicks_ordinary_auction_review.storefront_confirmations enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_confirmations
  from public,anon,authenticated,service_role;
create trigger preserve_storefront_confirmations before update or delete
  on soldkicks_ordinary_auction_review.storefront_confirmations for each row
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger preserve_storefront_confirmations_table before truncate
  on soldkicks_ordinary_auction_review.storefront_confirmations for each statement
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();

create function soldkicks_ordinary_auction_review.reserve_storefront_sandbox_confirmation(
  p_listing uuid, p_claim uuid, p_evidence uuid, p_intent text, p_seller_account text,
  p_origin text,p_deployment_id text,p_git_sha text,p_shipping jsonb
) returns text language plpgsql security invoker set search_path='' as $fn$
declare
  observed_at timestamptz;
  window_end timestamptz;
  prior soldkicks_ordinary_auction_review.storefront_confirmations%rowtype;
  expected_key text;
begin
  -- Same ordering as the other protected storefront writers:
  -- attestation, canonical listing, then private auction scope.
  perform 1 from soldkicks_ordinary_auction_review.storefront_bridge_scope a
    where a.singleton and a.enabled and a.preview_origin=p_origin
      and a.project_id='prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx'
      and a.deployment_id=p_deployment_id and a.git_sha=p_git_sha
      and a.protection_evidence='vercel_control_plane_and_signed_out_probe'
      and a.verified_at<=clock_timestamp() and a.expires_at>clock_timestamp()
    for share;
  if not found then return null; end if;

  perform 1 from soldkicks_ordinary_auction_review.storefront_prepared_intents i
    join soldkicks_ordinary_auction_review.storefront_dispatch_evidence e on e.claim_id=i.claim_id
    join soldkicks_ordinary_auction_review.claims a on a.claim_id=i.claim_id
    join soldkicks_ordinary_auction_review.scopes s on s.lane=a.lane and s.scope_id=a.scope_id
    where i.claim_id=p_claim and i.provider_intent=p_intent and i.ship_to=p_shipping and e.evidence_id=p_evidence
      and s.lane='ordinary_storefront' and s.scope_id=p_listing and s.listing_id=p_listing
      and not s.livemode and s.seller_account=p_seller_account
      and s.seller_account<>'acct_1UhOA1LgC2aFSiLC';
  if not found then return null; end if;
  if soldkicks_ordinary_auction_review.prepare_storefront_dispatch_evidence(
    p_listing,p_claim,null) is distinct from p_evidence then return null; end if;

  -- Dispatch preparation holds the canonical listing and the private scope
  -- through this transaction, serializing reservations against new holds.
  if exists(select 1 from soldkicks_ordinary_auction_review.storefront_capture_evidence where claim_id=p_claim)
    then return null; end if;
  observed_at := clock_timestamp();
  select a.retry_until into window_end from soldkicks_ordinary_auction_review.winner_attempts a
    where a.claim_id=p_claim;
  if not found or window_end<=observed_at then return null; end if;

  expected_key := 'sk-storefront-test-confirm-v1:' || p_claim::text;
  select * into prior from soldkicks_ordinary_auction_review.storefront_confirmations where claim_id=p_claim;
  if found then
    return case when prior.confirm_key=expected_key and observed_at<prior.retry_until then prior.confirm_key else null end;
  end if;
  insert into soldkicks_ordinary_auction_review.storefront_confirmations(claim_id,confirm_key,reserved_at,retry_until)
    values(p_claim,expected_key,observed_at,least(window_end,observed_at + interval '10 hours'));
  return expected_key;
end;
$fn$;
revoke all on function soldkicks_ordinary_auction_review.reserve_storefront_sandbox_confirmation(uuid,uuid,uuid,text,text,text,text,text,jsonb)
  from public,anon,authenticated,service_role;
commit;
