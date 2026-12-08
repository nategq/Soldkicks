-- Dormant operator-only evidence recorder after paid-moderation-quarantine.
-- No operator enrollment, Stripe writes, order, fulfill, release, or relist.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
create table soldkicks_auction_direct.paid_capture_operators(
  actor_id uuid primary key references auth.users(id),
  enrolled_at timestamptz not null default clock_timestamp()
);
create table soldkicks_auction_direct.quarantined_refund_records(
  round_id uuid primary key references soldkicks_auction_direct.paid_moderation_quarantine(round_id),
  actor_id uuid not null references auth.users(id),
  charge_id text not null unique check(charge_id~'^ch_[A-Za-z0-9]{4,120}$'),
  refund_id text not null unique check(refund_id~'^re_[A-Za-z0-9]{4,120}$'),
  refund_cents integer not null check(refund_cents between 500 and 1000000),
  verified_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_auction_direct.paid_capture_operators enable row level security;
alter table soldkicks_auction_direct.quarantined_refund_records enable row level security;
revoke all on soldkicks_auction_direct.paid_capture_operators,soldkicks_auction_direct.quarantined_refund_records
  from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.authorize_paid_capture_operator(p_actor uuid,p_admin_email text)
returns void language plpgsql security definer set search_path='' as $auth$
begin
  if p_actor is null or not exists(select 1 from soldkicks_auction_direct.paid_capture_operators o where o.actor_id=p_actor)
    then raise insufficient_privilege using message='Administrator authorization is required'; end if;
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
end;
$auth$;
revoke all on function soldkicks_auction_direct.authorize_paid_capture_operator(uuid,text) from public,anon,authenticated,service_role;

create function public.soldkicks_auction_list_quarantined_captures(p_actor uuid,p_admin_email text)
returns jsonb language plpgsql security definer set search_path='' as $list$
declare result jsonb;
begin
  perform soldkicks_auction_direct.authorize_paid_capture_operator(p_actor,p_admin_email);
  select coalesce(jsonb_agg(rows.entry order by rows.recorded_at,rows.round_id),'[]'::jsonb) into result
  from (
    select q.recorded_at,q.round_id,jsonb_build_object('roundId',q.round_id,'grossCents',h.amount_cents,
      'createdAt',q.recorded_at,'state','pending') entry
    from soldkicks_auction_direct.paid_moderation_quarantine q
    join soldkicks_auction_direct.terminal_handoffs h on h.round_id=q.round_id and h.action='paid_order'
    where not exists(select 1 from soldkicks_auction_direct.quarantined_refund_records r where r.round_id=q.round_id)
    order by q.recorded_at,q.round_id limit 25
  ) rows;
  return result;
end;
$list$;

create function public.soldkicks_auction_read_quarantined_capture(p_round uuid,p_actor uuid,p_admin_email text)
returns jsonb language plpgsql security definer set search_path='' as $read$
declare result jsonb;
begin
  perform soldkicks_auction_direct.authorize_paid_capture_operator(p_actor,p_admin_email);
  select jsonb_build_object('roundId',h.round_id,'claimKey',h.claim_key,'intentId',h.intent_id,
    'sellerAccount',h.seller_account,'grossCents',h.amount_cents,'feeCents',h.fee_cents,
    'state',case when r.round_id is null then 'pending' else 'refunded' end) into result
  from soldkicks_auction_direct.paid_moderation_quarantine q
  join soldkicks_auction_direct.terminal_handoffs h on h.round_id=q.round_id and h.action='paid_order'
  left join soldkicks_auction_direct.quarantined_refund_records r on r.round_id=q.round_id
  where q.round_id=p_round;
  return result;
end;
$read$;

-- Evidence is submitted only by the trusted server after live, seller-scoped
-- readback of the exact original Stripe intent, latest charge and sole refund.
-- The database cannot itself authenticate provider evidence or issue refunds.
create function public.soldkicks_auction_record_quarantined_refund(
  p_round uuid,p_actor uuid,p_admin_email text,p_evidence jsonb
) returns text language plpgsql security definer set search_path='' as $record$
declare h soldkicks_auction_direct.terminal_handoffs%rowtype;
  recorded soldkicks_auction_direct.quarantined_refund_records%rowtype;
  charge_id text; refund_id text;
begin
  perform soldkicks_auction_direct.authorize_paid_capture_operator(p_actor,p_admin_email);
  if p_round is null or p_evidence is null or jsonb_typeof(p_evidence)<>'object' then return 'review'; end if;
  if p_evidence-array['sellerAccount','intentId','chargeId','refundId','refundCents','amountRefundedCents',
      'currency','status','livemode','chargeCaptured','chargeDisputed','singleFullRefund']<>'{}'::jsonb
    then return 'review'; end if;
  -- Only one resolver at a time per incident. No order/round/listing locks
  -- or updates; inconsistent concurrent financial evidence fails closed.
  perform 1 from soldkicks_auction_direct.paid_moderation_quarantine q where q.round_id=p_round for update;
  if not found then return 'review'; end if;
  select * into h from soldkicks_auction_direct.terminal_handoffs where round_id=p_round and action='paid_order';
  if not found or not exists(select 1 from soldkicks_auction_direct.terminal_events
       where round_id=p_round and event_id=h.initial_event)
    or not exists(select 1 from soldkicks_auction_direct.claims c join soldkicks_auction_direct.winner_stock_reservations s
        on s.round_id=c.round_id and s.claim_key=c.claim_key where c.round_id=p_round and c.state='charging'
        and row(c.claim_key,c.stripe_intent,c.seller_id,c.buyer_id,c.seller_account,c.amount_cents,c.fee_cents)
          =row(h.claim_key,h.intent_id,h.seller_id,h.buyer_id,h.seller_account,h.amount_cents,h.fee_cents))
    or exists(select 1 from soldkicks_auction_direct.canonical_orders o where o.round_id=p_round)
    or exists(select 1 from soldkicks_auction_direct.terminal_releases r where r.round_id=p_round)
    then return 'review'; end if;
  charge_id:=p_evidence->>'chargeId';
  refund_id:=p_evidence->>'refundId';
  if charge_id is null or charge_id!~'^ch_[A-Za-z0-9]{4,120}$' or refund_id is null or refund_id!~'^re_[A-Za-z0-9]{4,120}$'
    or p_evidence is distinct from jsonb_build_object('sellerAccount',h.seller_account,'intentId',h.intent_id,
      'chargeId',charge_id,'refundId',refund_id,'refundCents',h.amount_cents,'amountRefundedCents',h.amount_cents,
      'currency','usd','status','succeeded','livemode',true,'chargeCaptured',true,'chargeDisputed',false,'singleFullRefund',true)
    then return 'review'; end if;
  select * into recorded from soldkicks_auction_direct.quarantined_refund_records t where t.round_id=p_round;
  if found then
    return case when row(recorded.charge_id,recorded.refund_id,recorded.refund_cents)
      =row(charge_id,refund_id,h.amount_cents) then 'duplicate' else 'review' end;
  end if;
  insert into soldkicks_auction_direct.quarantined_refund_records(round_id,actor_id,charge_id,refund_id,refund_cents)
    values(p_round,p_actor,charge_id,refund_id,h.amount_cents);
  return 'recorded';
exception when unique_violation then return 'review';
end;
$record$;
revoke all on function public.soldkicks_auction_list_quarantined_captures(uuid,text),
  public.soldkicks_auction_read_quarantined_capture(uuid,uuid,text),
  public.soldkicks_auction_record_quarantined_refund(uuid,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_list_quarantined_captures(uuid,text),
  public.soldkicks_auction_read_quarantined_capture(uuid,uuid,text),
  public.soldkicks_auction_record_quarantined_refund(uuid,uuid,text,jsonb) to service_role;
commit;
