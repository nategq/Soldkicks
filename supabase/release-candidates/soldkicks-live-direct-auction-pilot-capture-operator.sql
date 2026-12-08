-- DORMANT after the production quarantined-refund recorder. No operator
-- enrollment or change to owner/admin authority, orders, inventory or Stripe.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
alter table soldkicks_auction_direct.paid_capture_operators
 add column seller_account text,
 add column operator_email text,
 add constraint paid_capture_operator_exact_seller_scope check(
   (seller_account is null and operator_email is null) or
   (actor_id='f15640dd-29a2-41d7-b095-53af68694072'::uuid and seller_account='acct_1Uk6uMQ6vSdwFPCm'
     and operator_email is not null and lower(btrim(operator_email))=operator_email and position('@' in operator_email)>1)
 );
-- Current owner must use the scoped SoldKicks merchant lane. The separate
-- test merchant login is never a capture operator. No global role changes.
alter table soldkicks_auction_direct.paid_capture_operators
 add constraint paid_capture_pilot_never_unscoped check(
   actor_id<>'9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid and (actor_id<>'f15640dd-29a2-41d7-b095-53af68694072'::uuid or seller_account is not null)
 );

create function soldkicks_auction_direct.exact_pilot_capture_operator(p_actor uuid,p_email text)
returns boolean language sql stable security definer set search_path='' as $scope$
 select coalesce(p_actor='f15640dd-29a2-41d7-b095-53af68694072'::uuid and
   p_email is not null and exists(
   select 1 from soldkicks_auction_direct.paid_capture_operators o
   join auth.users u on u.id=o.actor_id and u.email_confirmed_at is not null
   join public.marketplace_profiles host on host.id=o.actor_id
   join public.soldkicks_live_direct_seller_pilot p on p.profile_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid
     and p.stripe_account_id=o.seller_account
   join public.marketplace_profiles m on m.id=p.profile_id and m.stripe_account_id is null
   where o.actor_id=p_actor and o.seller_account='acct_1Uk6uMQ6vSdwFPCm'
     and lower(u.email)=o.operator_email and lower(btrim(p_email))=o.operator_email and p.consent_at is not null
     and p.consent_version='soldkicks-live-direct-onboarding-v1'
     and not public.marketplace_account_is_banned(o.actor_id)
     and not exists(select 1 from public.sneaker_listings l where l.seller_id=m.id and l.is_official)
 ),false)
$scope$;
revoke all on function soldkicks_auction_direct.exact_pilot_capture_operator(uuid,text) from public,anon,authenticated,service_role;

create function public.soldkicks_auction_is_pilot_capture_operator(p_actor uuid,p_email text)
returns boolean language sql stable security definer set search_path='' as $scope$
 select soldkicks_auction_direct.exact_pilot_capture_operator(p_actor,p_email)
$scope$;
revoke all on function public.soldkicks_auction_is_pilot_capture_operator(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_is_pilot_capture_operator(uuid,text) to service_role;

create or replace function soldkicks_auction_direct.authorize_paid_capture_operator(p_actor uuid,p_admin_email text)
returns void language plpgsql security definer set search_path='' as $auth$
declare scope_account text;
begin
 select o.seller_account into scope_account
   from soldkicks_auction_direct.paid_capture_operators o where o.actor_id=p_actor for share;
 if not found then raise insufficient_privilege using message='Payment review authorization is required'; end if;
 if scope_account is null then
   perform public.require_marketplace_moderator(p_actor,p_admin_email);
 elsif not soldkicks_auction_direct.exact_pilot_capture_operator(p_actor,p_admin_email) then
   raise insufficient_privilege using message='Payment review authorization is required';
 end if;
end;
$auth$;

create function soldkicks_auction_direct.capture_operator_can_see(p_actor uuid,p_seller uuid,p_account text)
returns boolean language sql stable security definer set search_path='' as $scope$
 select exists(select 1 from soldkicks_auction_direct.paid_capture_operators o where o.actor_id=p_actor and
   (o.seller_account is null or (p_seller='9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid and o.seller_account=p_account
     and soldkicks_auction_direct.exact_pilot_capture_operator(p_actor,o.operator_email))))
$scope$;
revoke all on function soldkicks_auction_direct.capture_operator_can_see(uuid,uuid,text) from public,anon,authenticated,service_role;

create or replace function public.soldkicks_auction_list_quarantined_captures(p_actor uuid,p_admin_email text)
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
    where soldkicks_auction_direct.capture_operator_can_see(p_actor,h.seller_id,h.seller_account)
      and not exists(select 1 from soldkicks_auction_direct.quarantined_refund_records r where r.round_id=q.round_id)
    order by q.recorded_at,q.round_id limit 25
  ) rows;
  return result;
end;
$list$;

create or replace function public.soldkicks_auction_read_quarantined_capture(p_round uuid,p_actor uuid,p_admin_email text)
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
  where q.round_id=p_round and soldkicks_auction_direct.capture_operator_can_see(p_actor,h.seller_id,h.seller_account);
  return result;
end;
$read$;

-- Evidence is submitted only by the trusted server after live, seller-scoped
-- readback of the exact original Stripe intent, latest charge and sole refund.
-- The database cannot itself authenticate provider evidence or issue refunds.
create or replace function public.soldkicks_auction_record_quarantined_refund(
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
  perform 1 from soldkicks_auction_direct.paid_moderation_quarantine q
    join soldkicks_auction_direct.terminal_handoffs proof on proof.round_id=q.round_id and proof.action='paid_order'
    where q.round_id=p_round and soldkicks_auction_direct.capture_operator_can_see(p_actor,proof.seller_id,proof.seller_account)
    for update of q;
  if not found then return 'review'; end if;
  select * into h from soldkicks_auction_direct.terminal_handoffs where round_id=p_round and action='paid_order'
      and soldkicks_auction_direct.capture_operator_can_see(p_actor,seller_id,seller_account);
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
commit;
