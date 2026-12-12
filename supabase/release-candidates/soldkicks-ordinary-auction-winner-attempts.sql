-- Dormant Sandbox-only supplement. In a local rehearsal, apply the
-- soldkicks-ordinary-auction-consent-and-claims.sql candidate first.
-- This records one immutable attempt and a one-way hold; neither operation
-- is a dispatch lease, a provider authorization, or a payout instruction.
begin;

create table soldkicks_ordinary_auction_review.winner_attempts (
  claim_id uuid primary key references soldkicks_ordinary_auction_review.claims(claim_id),
  reservation_key text not null unique,
  reserved_at timestamptz not null,
  retry_until timestamptz not null check (retry_until = reserved_at + interval '10 hours')
);

create table soldkicks_ordinary_auction_review.winner_holds (
  claim_id uuid primary key references soldkicks_ordinary_auction_review.claims(claim_id),
  reason text not null check (reason in ('disputed','cancelled','refunded','shipping_review','provider_review')),
  recorded_at timestamptz not null default clock_timestamp()
);

alter table soldkicks_ordinary_auction_review.winner_attempts enable row level security;
alter table soldkicks_ordinary_auction_review.winner_holds enable row level security;
revoke all on soldkicks_ordinary_auction_review.winner_attempts,
  soldkicks_ordinary_auction_review.winner_holds from public, anon, authenticated, service_role;

create function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence()
returns trigger language plpgsql security invoker set search_path = '' as $fn$
begin
  raise exception 'Ordinary winner attempt evidence is append-only' using errcode = '55000';
end;
$fn$;

create trigger preserve_winner_attempt_row before update or delete
  on soldkicks_ordinary_auction_review.winner_attempts for each row
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger preserve_winner_attempt_table before truncate
  on soldkicks_ordinary_auction_review.winner_attempts for each statement
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger preserve_winner_hold_row before update or delete
  on soldkicks_ordinary_auction_review.winner_holds for each row
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger preserve_winner_hold_table before truncate
  on soldkicks_ordinary_auction_review.winner_holds for each statement
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();

-- Future callers must use the canonical lane/scope under its authoritative
-- lock and supply the exact canonical claim. Do not accept these arguments
-- directly from a browser. The first normalized hold reason is retained.
create function soldkicks_ordinary_auction_review.record_winner_hold(
  p_lane text, p_scope uuid, p_claim uuid, p_reason text
) returns boolean language plpgsql security invoker set search_path = '' as $fn$
declare
  prior_reason text;
begin
  if p_reason is null or p_reason not in ('disputed','cancelled','refunded','shipping_review','provider_review')
    then return false; end if;
  perform 1 from soldkicks_ordinary_auction_review.scopes
    where lane = p_lane and scope_id = p_scope and not livemode for update;
  if not found then return false; end if;
  perform 1 from soldkicks_ordinary_auction_review.claims
    where lane = p_lane and scope_id = p_scope and claim_id = p_claim;
  if not found then return false; end if;

  insert into soldkicks_ordinary_auction_review.winner_holds(claim_id, reason)
    values (p_claim, p_reason) on conflict (claim_id) do nothing;
  select reason into prior_reason from soldkicks_ordinary_auction_review.winner_holds
    where claim_id = p_claim;
  return prior_reason = p_reason;
end;
$fn$;

-- The reservation identity is stable per settlement scope; it is not a
-- Stripe API key and not a replacement for prepare/confirm stage keys. No
-- caller-supplied idempotency key or payment amount enters this routine.
-- The explicit external hold argument is an additional fail-closed check,
-- not a replacement for the durable hold or a fresh pre-dispatch recheck.
create function soldkicks_ordinary_auction_review.reserve_winner_attempt(
  p_lane text, p_scope uuid, p_claim uuid, p_external_hold_reason text
) returns text language plpgsql security invoker set search_path = '' as $fn$
declare
  existing soldkicks_ordinary_auction_review.winner_attempts%rowtype;
  moment timestamptz;
  stable_key text;
begin
  if p_external_hold_reason is not null then return null; end if;
  perform 1 from soldkicks_ordinary_auction_review.scopes
    where lane = p_lane and scope_id = p_scope and not livemode for update;
  if not found then return null; end if;
  perform 1 from soldkicks_ordinary_auction_review.claims
    where lane = p_lane and scope_id = p_scope and claim_id = p_claim;
  if not found or exists (
    select 1 from soldkicks_ordinary_auction_review.winner_holds where claim_id = p_claim
  ) then return null; end if;

  moment := clock_timestamp();
  select * into existing from soldkicks_ordinary_auction_review.winner_attempts
    where claim_id = p_claim;
  if found then
    -- Expiry preserves evidence. There is no path to a second key.
    return case when moment < existing.retry_until then existing.reservation_key else null end;
  end if;

  stable_key := 'sk-ordinary-auction-reservation-v1:' || p_lane || ':' || p_scope::text;
  insert into soldkicks_ordinary_auction_review.winner_attempts
    (claim_id, reservation_key, reserved_at, retry_until)
    values (p_claim, stable_key, moment, moment + interval '10 hours');
  return stable_key;
end;
$fn$;

revoke all on function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence(),
  soldkicks_ordinary_auction_review.record_winner_hold(text,uuid,uuid,text),
  soldkicks_ordinary_auction_review.reserve_winner_attempt(text,uuid,uuid,text)
  from public, anon, authenticated, service_role;
commit;
