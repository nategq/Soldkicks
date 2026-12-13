-- Protected Sandbox candidate, applied after storefront-dispatch-evidence.
-- Private readback bindings only: no provider calls, live permissions, public
-- route grants, order creation, confirmation, transfer or payout instructions.
begin;

-- Keep the exact address, never a mutable profile address. The protected
-- server validates it against the canonical pin and the provider readback first.
create function soldkicks_ordinary_auction_review.storefront_shipping_valid(p jsonb)
returns boolean language sql immutable security invoker set search_path = '' as $fn$
  select case when jsonb_typeof(p)='object' and jsonb_typeof(p->'address')='object' then coalesce(
    p-array['name','address']='{}'::jsonb
    and (p->'address')-array['line1','line2','city','state','postal_code','country']='{}'::jsonb
    and jsonb_typeof(p->'name')='string' and length(btrim(p->>'name')) between 1 and 90
    and jsonb_typeof(p->'address'->'line1')='string' and length(btrim(p->'address'->>'line1')) between 1 and 160
    and (not (p->'address'?'line2') or (jsonb_typeof(p->'address'->'line2')='string'
      and length(btrim(p->'address'->>'line2')) between 1 and 160))
    and jsonb_typeof(p->'address'->'city')='string' and length(btrim(p->'address'->>'city')) between 1 and 100
    and concat(p->>'name',p->'address'->>'line1',p->'address'->>'line2',p->'address'->>'city') !~ '[[:cntrl:]]'
    and p->'address'->>'country'='US'
    and p->'address'->>'state' in (
      'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
      'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NC','ND','OH','OK','OR','PA','RI','SC','SD',
      'TN','TX','UT','VT','VA','WA','WV','WI','WY')
    and p->'address'->>'postal_code' ~ '^[0-9]{5}(-[0-9]{4})?$'
    and p->'address'->>'postal_code' !~ '^(005[0-9]{2}|1[0-4][0-9]{3}|06390)(-[0-9]{4})?$',false) else false end
$fn$;
revoke all on function soldkicks_ordinary_auction_review.storefront_shipping_valid(jsonb)
  from public,anon,authenticated,service_role;

create table soldkicks_ordinary_auction_review.storefront_prepared_intents (
  claim_id uuid primary key references soldkicks_ordinary_auction_review.storefront_dispatch_evidence(claim_id),
  provider_intent text not null unique check (provider_intent ~ '^pi_[A-Za-z0-9]{4,120}$'),
  ship_to jsonb not null check (soldkicks_ordinary_auction_review.storefront_shipping_valid(ship_to)),
  bound_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_ordinary_auction_review.storefront_prepared_intents enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_prepared_intents
  from public, anon, authenticated, service_role;
create trigger preserve_storefront_prepared_intent before update or delete
  on soldkicks_ordinary_auction_review.storefront_prepared_intents for each row
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();
create trigger preserve_storefront_prepared_intent_table before truncate
  on soldkicks_ordinary_auction_review.storefront_prepared_intents for each statement
  execute function soldkicks_ordinary_auction_review.keep_winner_attempt_evidence();

-- A future protected worker must independently verify this unconfirmed
-- provider object under the exact connected seller account, including its
-- metadata and the locked shipping address, before handing off the facts.
-- Return an evidence acknowledgement only. No caller may charge using it.
create function soldkicks_ordinary_auction_review.bind_storefront_prepared_intent(
  p_listing uuid, p_claim uuid, p_evidence uuid, p_seller_account text,
  p_winning_bid uuid, p_buyer uuid, p_pin uuid, p_amount integer, p_fee integer,
  p_intent text, p_livemode boolean, p_status text, p_shipping jsonb
) returns boolean language plpgsql security invoker set search_path = '' as $fn$
declare
  accepted boolean;
  actual_evidence uuid;
begin
  if p_intent is null or p_intent !~ '^pi_[A-Za-z0-9]{4,120}$'
    or p_evidence is null or p_livemode is distinct from false
    or p_status is distinct from 'requires_confirmation'
    or not soldkicks_ordinary_auction_review.storefront_shipping_valid(p_shipping) then return false; end if;

  -- Do not create missing dispatch evidence as a side effect of binding.
  perform 1 from soldkicks_ordinary_auction_review.storefront_dispatch_evidence
    where claim_id = p_claim and evidence_id = p_evidence;
  if not found then return false; end if;
  actual_evidence := soldkicks_ordinary_auction_review.prepare_storefront_dispatch_evidence(
    p_listing,p_claim,null);
  if actual_evidence is distinct from p_evidence then return false; end if;

  perform 1 from soldkicks_ordinary_auction_review.scopes s
    join soldkicks_ordinary_auction_review.claims a
      on a.lane = s.lane and a.scope_id = s.scope_id
    join soldkicks_ordinary_auction_review.consents c
      on c.lane = a.lane and c.scope_id = a.scope_id and c.bid_id = a.winning_bid_id
    where s.lane = 'ordinary_storefront' and s.scope_id = p_listing and not s.livemode
      and a.claim_id = p_claim and a.winning_bid_id = p_winning_bid
      and s.seller_account = p_seller_account and c.buyer_id = p_buyer
      and c.shipping_pin = p_pin and c.amount_cents = p_amount and c.fee_cents = p_fee;
  if not found then return false; end if;

  insert into soldkicks_ordinary_auction_review.storefront_prepared_intents(claim_id,provider_intent,ship_to)
    values(p_claim,p_intent,p_shipping) on conflict do nothing;
  select i.provider_intent = p_intent and i.ship_to = p_shipping into accepted
    from soldkicks_ordinary_auction_review.storefront_prepared_intents i where i.claim_id=p_claim;
  return coalesce(accepted,false);
end;
$fn$;
revoke all on function soldkicks_ordinary_auction_review.bind_storefront_prepared_intent(
  uuid,uuid,uuid,text,uuid,uuid,uuid,integer,integer,text,boolean,text,jsonb)
  from public, anon, authenticated, service_role;
commit;
