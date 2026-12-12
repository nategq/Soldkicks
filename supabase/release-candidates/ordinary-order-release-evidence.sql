-- Sandbox-only observation. This file is NOT a migration. The view does not
-- claim, release, reserve, transfer or pay money. It exposes no payout amount.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '10s';

create view public.ordinary_order_release_evidence
with (security_invoker = true) as
select o.id as order_id, o.seller_id, 'buy_now'::text as selling_mode,
       case
         when o.transfer_started_at is not null or o.transfer_id is not null
           or o.state = 'transferred' then 'prior_transfer_review'
         when o.state = 'void' then 'canceled'
         when o.hold_reason is not null or o.state = 'blocked' then 'on_hold'
         when o.state <> 'paid' or o.paid_at is null
           or o.charge_id is null or o.intent_id is null then 'awaiting_payment'
         when o.beta_ship_to is null or o.shipping is distinct from o.beta_ship_to
           then 'shipping_review'
         when o.registered_at is null or o.tracking_tag is null
           or o.tracking_number is null or o.carrier_code is null then 'awaiting_registration'
         when o.pickup_at is null then 'awaiting_pickup'
         when o.pickup_at < o.registered_at or o.pickup_at > statement_timestamp()
           then 'shipping_review'
         else 'pickup_recorded'
       end as evidence_state,
       o.paid_at, o.registered_at, o.pickup_at,
       false as release_authorized
from public.ordinary_buy_now_orders o
where o.livemode is false;

revoke all on public.ordinary_order_release_evidence from public, anon, authenticated, service_role;
grant select on public.ordinary_order_release_evidence to service_role;
commit;
