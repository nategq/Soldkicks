-- Protected Sandbox candidate after storefront-intent-binding. Records a
-- signed successful capture readback without fulfilling an order or releasing
-- funds. Not an ordinary migration and not granted to PostgREST/app roles.
begin;
create table soldkicks_ordinary_auction_review.storefront_capture_evidence (
  claim_id uuid primary key references soldkicks_ordinary_auction_review.storefront_prepared_intents(claim_id),
  provider_event text not null unique check (provider_event ~ '^evt_[A-Za-z0-9]{4,120}$'),
  provider_charge text not null unique check (provider_charge ~ '^ch_[A-Za-z0-9]{4,120}$'),
  received_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_ordinary_auction_review.storefront_capture_evidence enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_capture_evidence
  from public, anon, authenticated, service_role;
create trigger preserve_storefront_capture_evidence before update or delete
  on soldkicks_ordinary_auction_review.storefront_capture_evidence for each row
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger preserve_storefront_capture_evidence_table before truncate
  on soldkicks_ordinary_auction_review.storefront_capture_evidence for each statement
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();

create function soldkicks_ordinary_auction_review.record_storefront_capture_evidence(
  p_listing uuid, p_claim uuid, p_dispatch uuid, p_winning_bid uuid, p_buyer uuid,
  p_pin uuid, p_seller_account text, p_amount integer, p_fee integer,
  p_intent text, p_event text, p_charge text, p_shipping jsonb
) returns text language plpgsql security invoker set search_path = '' as $fn$
declare
  inserted bigint;
  prior soldkicks_ordinary_auction_review.storefront_capture_evidence%rowtype;
begin
  if p_event is null or p_event !~ '^evt_[A-Za-z0-9]{4,120}$'
    or p_charge is null or p_charge !~ '^ch_[A-Za-z0-9]{4,120}$' then return null; end if;

  -- Do not run pre-charge admission here. Amount received is an irreversible
  -- evidence fact even after retry expiry, listing moderation or a hold.
  perform 1 from soldkicks_ordinary_auction_review.scopes s
    join soldkicks_ordinary_auction_review.claims a
      on a.lane = s.lane and a.scope_id = s.scope_id
    join soldkicks_ordinary_auction_review.consents c
      on c.lane = a.lane and c.scope_id = a.scope_id and c.bid_id = a.winning_bid_id
    join soldkicks_ordinary_auction_review.storefront_dispatch_evidence d on d.claim_id = a.claim_id
    join soldkicks_ordinary_auction_review.storefront_prepared_intents i on i.claim_id = a.claim_id
    where s.lane = 'ordinary_storefront' and s.scope_id = p_listing and not s.livemode
      and a.claim_id = p_claim and a.winning_bid_id = p_winning_bid and d.evidence_id = p_dispatch
      and c.buyer_id = p_buyer and c.shipping_pin = p_pin and i.provider_intent = p_intent and i.ship_to = p_shipping
      and s.seller_account = p_seller_account and c.amount_cents = p_amount and c.fee_cents = p_fee
    for update of s;
  if not found then return null; end if;

  insert into soldkicks_ordinary_auction_review.storefront_capture_evidence(claim_id,provider_event,provider_charge)
    values(p_claim,p_event,p_charge) on conflict do nothing;
  get diagnostics inserted = row_count;

  select * into prior from soldkicks_ordinary_auction_review.storefront_capture_evidence where claim_id = p_claim;
  if not found or prior.provider_charge is distinct from p_charge or prior.provider_event is distinct from p_event
    then return null; end if;

  if exists (select 1 from soldkicks_ordinary_auction_review.winner_holds where claim_id = p_claim) then
    return 'recorded_for_review';
  end if;
  return case when inserted = 1 then 'recorded' else 'replay' end;
end;
$fn$;
revoke all on function soldkicks_ordinary_auction_review.record_storefront_capture_evidence(
  uuid,uuid,uuid,uuid,uuid,uuid,text,integer,integer,text,text,text,jsonb)
  from public, anon, authenticated, service_role;
commit;
