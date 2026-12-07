-- Dormant candidate. Depends on the exact private claims schema and pipeline.
-- Only the authenticated seller-scoped Stripe transport may call these service RPCs.
-- Terminal handoffs are not canonical orders or replacement rounds; no consumer is enabled.
begin;
create table soldkicks_auction_direct.provider_attempts(
  round_id uuid not null references soldkicks_auction_direct.claims(round_id),
  lane text not null check(lane in ('create','confirm')),
  claim_key uuid not null,
  idempotency_key text not null unique,
  intent_id text,
  opened_at timestamptz not null,
  expires_at timestamptz not null check(expires_at>opened_at),
  primary key(round_id,lane),
  check((lane='create' and intent_id is null) or (lane='confirm' and intent_id is not null))
);
create table soldkicks_auction_direct.terminal_handoffs(
  round_id uuid primary key references soldkicks_auction_direct.claims(round_id),
  claim_key uuid not null unique,
  intent_id text not null unique,
  initial_event text not null unique,
  action text not null check(action in ('paid_order','zero_capture_relist')),
  buyer_id uuid not null,
  seller_id uuid not null,
  seller_account text not null,
  amount_cents integer not null,
  fee_cents integer not null,
  created_at timestamptz not null default clock_timestamp()
);
create table soldkicks_auction_direct.terminal_events(
  event_id text primary key,
  round_id uuid not null references soldkicks_auction_direct.terminal_handoffs(round_id),
  received_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_auction_direct.provider_attempts enable row level security;
alter table soldkicks_auction_direct.terminal_handoffs enable row level security;
alter table soldkicks_auction_direct.terminal_events enable row level security;
revoke all on soldkicks_auction_direct.provider_attempts,soldkicks_auction_direct.terminal_handoffs,
  soldkicks_auction_direct.terminal_events from public,anon,authenticated,service_role;

create function public.soldkicks_auction_reserve_provider_lane(
  p_round uuid,p_claim uuid,p_lane text,p_key text,p_intent text
) returns boolean language plpgsql security definer set search_path='' as $store$
declare c soldkicks_auction_direct.claims%rowtype;
  a soldkicks_auction_direct.provider_attempts%rowtype;
  t timestamptz;
begin
  if p_round is null or p_claim is null or p_lane is null or p_lane not in ('create','confirm')
    or p_key is null or p_key!~('^soldkicks-auction-v1-'||p_lane||'-[a-f0-9]{64}$') then return false; end if;
  select * into c from soldkicks_auction_direct.claims where round_id=p_round for update;
  if not found or c.claim_key<>p_claim or c.state not in ('reserved','charging')
    or exists(select 1 from soldkicks_auction_direct.terminal_handoffs where round_id=p_round)
    or (p_lane='create' and (p_intent is not null or c.stripe_intent is not null))
    or (p_lane='confirm' and (p_intent is null or c.stripe_intent is distinct from p_intent))
    then return false; end if;
  t:=clock_timestamp();
  select * into a from soldkicks_auction_direct.provider_attempts where round_id=p_round and lane=p_lane;
  if found then
    return a.claim_key=p_claim and a.idempotency_key=p_key and a.intent_id is not distinct from p_intent and t<a.expires_at;
  end if;
  insert into soldkicks_auction_direct.provider_attempts values(p_round,p_lane,p_claim,p_key,p_intent,t,t+interval '10 hours');
  return true;
exception when unique_violation then return false;
end;
$store$;

create function public.soldkicks_auction_bind_provider_intent(p_round uuid,p_claim uuid,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $store$
declare c soldkicks_auction_direct.claims%rowtype; a soldkicks_auction_direct.provider_attempts%rowtype;
begin
  if p_claim is null or p_intent is null or p_intent!~'^pi_[A-Za-z0-9]{4,120}$' then return false; end if;
  select * into c from soldkicks_auction_direct.claims where round_id=p_round for update;
  if not found or c.claim_key<>p_claim or c.state not in ('reserved','charging')
    or exists(select 1 from soldkicks_auction_direct.terminal_handoffs where round_id=p_round)
    then return false; end if;
  if c.stripe_intent is not null then return c.stripe_intent=p_intent; end if;
  select * into a from soldkicks_auction_direct.provider_attempts where round_id=p_round and lane='create';
  if not found or a.claim_key<>p_claim or a.expires_at<=clock_timestamp() then return false; end if;
  update soldkicks_auction_direct.claims set stripe_intent=p_intent,state='charging'
    where round_id=p_round and claim_key=p_claim and stripe_intent is null;
  return found;
exception when unique_violation then return false;
end;
$store$;

-- Input comes only after the worker verifies signed account, live mode,
-- PaymentIntent, exact latest Charge, amount and captured state. This does
-- not interpret a Stripe event header, status supplied by a buyer, or event metadata.
create function public.soldkicks_auction_queue_verified_terminal(
  p_round uuid,p_claim uuid,p_event text,p_intent text,p_action text
) returns text language plpgsql security definer set search_path='' as $store$
declare c soldkicks_auction_direct.claims%rowtype; h soldkicks_auction_direct.terminal_handoffs%rowtype; old_round uuid;
begin
  if p_claim is null or p_event is null or p_event!~'^evt_[A-Za-z0-9]{4,120}$' or
     p_intent is null or p_intent!~'^pi_[A-Za-z0-9]{4,120}$' or
     p_action is null or p_action not in ('paid_order','zero_capture_relist') then return 'review'; end if;
  select * into c from soldkicks_auction_direct.claims where round_id=p_round for update;
  if not found or c.claim_key<>p_claim or c.stripe_intent is distinct from p_intent
    or c.state not in ('reserved','charging') then return 'review'; end if;
  select round_id into old_round from soldkicks_auction_direct.terminal_events where event_id=p_event;
  if found and old_round<>p_round then return 'review'; end if;
  select * into h from soldkicks_auction_direct.terminal_handoffs where round_id=p_round;
  if found then
    if h.action<>p_action or h.claim_key<>p_claim or h.intent_id<>p_intent then return 'review'; end if;
    insert into soldkicks_auction_direct.terminal_events(event_id,round_id) values(p_event,p_round)
      on conflict(event_id) do nothing;
    select round_id into old_round from soldkicks_auction_direct.terminal_events where event_id=p_event;
    return case when old_round=p_round then 'duplicate' else 'review' end;
  end if;
  insert into soldkicks_auction_direct.terminal_handoffs
    (round_id,claim_key,intent_id,initial_event,action,buyer_id,seller_id,seller_account,amount_cents,fee_cents)
    values(p_round,p_claim,p_intent,p_event,p_action,c.buyer_id,c.seller_id,c.seller_account,c.amount_cents,c.fee_cents);
  insert into soldkicks_auction_direct.terminal_events(event_id,round_id) values(p_event,p_round);
  return 'applied';
exception when unique_violation then
  -- On a cross-round collision roll back both new rows, not just the event.
  return 'review';
end;
$store$;

revoke all on function public.soldkicks_auction_reserve_provider_lane(uuid,uuid,text,text,text),
  public.soldkicks_auction_bind_provider_intent(uuid,uuid,text),
  public.soldkicks_auction_queue_verified_terminal(uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_reserve_provider_lane(uuid,uuid,text,text,text),
  public.soldkicks_auction_bind_provider_intent(uuid,uuid,text),
  public.soldkicks_auction_queue_verified_terminal(uuid,uuid,text,text,text) to service_role;
commit;
