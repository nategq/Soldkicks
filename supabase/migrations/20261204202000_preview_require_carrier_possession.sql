begin;

-- Preview only: a signed delivery does not substitute for a distinct carrier possession scan.
-- CREATE OR REPLACE keeps the existing service-role-only grants.
create or replace function public.marketplace_preview_carrier_release_state(p_order uuid,p_provider text) returns table(
  shipment_status text,payment_livemode boolean,has_refund_or_dispute boolean,has_carrier_exception boolean,
  accepted_at timestamptz,delivered_at timestamptz,session_id text,payment_intent_id text,amount_cents integer
) language sql stable security invoker set search_path='' as $$
  select o.status,o.payment_livemode,
    exists(select 1 from public.refund_cases r where r.order_id=o.id and r.status<>'Declined'),
    evidence.blocked,evidence.accepted_at,evidence.delivered_at,o.stripe_session_id,o.stripe_payment_intent_id,o.amount_cents
  from public.orders o
  cross join lateral (
    select coalesce(bool_or(status in ('exception','returned','canceled')),false) as blocked,
      min(occurred_at) filter(where status in ('accepted','in_transit')
        and occurred_at>=now()-interval '14 days') as accepted_at,
      max(occurred_at) filter(where status='delivered') as delivered_at
    from public.marketplace_preview_carrier_events c where c.order_id=o.id and c.provider=p_provider
      and c.carrier=o.shipping_carrier and c.tracking_number=o.tracking_number
  ) evidence
  where o.id=p_order and not o.is_official and o.payment_livemode is false
$$;

-- Scan only recent positive carrier evidence. The worker rechecks the Stripe
-- charge, payout schedule, refunds and exact tracking binding before each transfer.
create or replace function public.marketplace_preview_carrier_candidates(p_provider text,p_mode text,p_not_after timestamptz)
returns table(order_id uuid) language sql stable security invoker set search_path='' as $$
  select c.order_id
  from public.marketplace_preview_carrier_events c
  join public.orders o on o.id=c.order_id and o.payment_livemode is false and not o.is_official
  join public.marketplace_preview_allocations a on a.order_id=o.id
  where c.provider=p_provider and c.occurred_at>=now()-interval '14 days' and c.occurred_at<=p_not_after
    and (p_mode='accepted-scan' and c.status in ('accepted','in_transit') or
      p_mode='delivery-grace' and c.status='delivered' and exists(
        select 1 from public.marketplace_preview_carrier_events prior
        where prior.order_id=c.order_id and prior.provider=c.provider and prior.carrier=c.carrier
          and prior.tracking_number=c.tracking_number and prior.status in ('accepted','in_transit')
          and prior.occurred_at between now()-interval '14 days' and c.occurred_at
      ))
    and o.status in ('shipped','delivered') and c.carrier=o.shipping_carrier and c.tracking_number=o.tracking_number
    and not exists(select 1 from public.refund_cases r where r.order_id=o.id and r.status<>'Declined')
    and not exists(select 1 from public.marketplace_preview_carrier_events adverse where adverse.order_id=o.id
      and adverse.provider=p_provider and adverse.carrier=o.shipping_carrier and adverse.tracking_number=o.tracking_number
      and adverse.status in ('exception','returned','canceled'))
    and exists(
      select 1 from jsonb_array_elements(case when jsonb_typeof(a.snapshot->'transfers')='array' then a.snapshot->'transfers' else '[]'::jsonb end) leg
      where case when jsonb_typeof(leg->'amountCents')='number' then (leg->>'amountCents')::numeric>0 else false end
        and not exists(select 1 from public.marketplace_preview_transfer_receipts receipt
          where receipt.order_id=o.id and receipt.role=leg->>'role')
    )
  group by c.order_id
  order by max(c.received_at) desc,c.order_id
  limit 50
$$;

commit;
