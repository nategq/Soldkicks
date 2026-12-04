begin;

create table public.marketplace_preview_carrier_events(
  provider text not null check(provider ~ '^[a-z0-9][a-z0-9_-]{1,31}$'),
  provider_event_id text not null check(provider_event_id ~ '^[a-zA-Z0-9_-]{1,115}$'),
  order_id uuid not null references public.orders(id) on delete cascade,
  carrier text not null check(carrier in ('USPS','UPS','FedEx')),
  tracking_number text not null,
  status text not null check(status in ('label_created','accepted','in_transit','delivered','exception','returned','canceled')),
  occurred_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  primary key(provider,provider_event_id)
);
alter table public.marketplace_preview_carrier_events enable row level security;
revoke all on public.marketplace_preview_carrier_events from public,anon,authenticated;
grant select,insert on public.marketplace_preview_carrier_events to service_role;
create index marketplace_preview_carrier_order_event on public.marketplace_preview_carrier_events(order_id,provider,occurred_at desc);

-- A service-side signature check is mandatory before calling this function.
-- Bind to the recorded shipment on an independently owned, paid sandbox order.
create function public.marketplace_preview_accept_carrier_event(
  p_provider text,p_event text,p_order uuid,p_carrier text,p_tracking text,p_status text,p_at timestamptz
) returns text language plpgsql security invoker set search_path='' as $$
declare prior public.marketplace_preview_carrier_events;
declare purchase public.orders;
begin
  select * into purchase from public.orders where id=p_order for update;
  if not found or purchase.is_official or purchase.payment_livemode is distinct from false
    or purchase.status not in ('shipped','delivered')
    or not (coalesce(left(purchase.stripe_session_id,8)='cs_test_',false)
      or coalesce(left(purchase.stripe_payment_intent_id,3)='pi_',false))
    or purchase.shipping_carrier is distinct from p_carrier or purchase.tracking_number is distinct from p_tracking
    or p_at is null or p_at<purchase.created_at or p_at<clock_timestamp()-interval '14 days'
    or p_at>clock_timestamp()+interval '5 minutes'
    or not soldkicks_fulfillment_private.valid_tracking(p_carrier,p_tracking) then return 'not_bound'; end if;
  insert into public.marketplace_preview_carrier_events(provider,provider_event_id,order_id,carrier,tracking_number,status,occurred_at)
    values(p_provider,p_event,p_order,p_carrier,p_tracking,p_status,p_at) on conflict do nothing returning * into prior;
  if found then return 'accepted'; end if;
  select * into prior from public.marketplace_preview_carrier_events
    where provider=p_provider and provider_event_id=p_event;
  if found and row(prior.order_id,prior.carrier,prior.tracking_number,prior.status,prior.occurred_at)
    is not distinct from row(p_order,p_carrier,p_tracking,p_status,p_at) then return 'replay'; end if;
  return 'conflict';
end
$$;

create function public.marketplace_preview_carrier_release_state(p_order uuid,p_provider text) returns table(
  shipment_status text,payment_livemode boolean,has_refund_or_dispute boolean,has_carrier_exception boolean,
  accepted_at timestamptz,delivered_at timestamptz,session_id text,payment_intent_id text,amount_cents integer
) language sql stable security invoker set search_path='' as $$
  select o.status,o.payment_livemode,
    exists(select 1 from public.refund_cases r where r.order_id=o.id and r.status<>'Declined'),
    evidence.blocked,evidence.accepted_at,evidence.delivered_at,o.stripe_session_id,o.stripe_payment_intent_id,o.amount_cents
  from public.orders o
  cross join lateral (
    select coalesce(bool_or(status in ('exception','returned','canceled')),false) as blocked,
      max(occurred_at) filter(where status in ('accepted','in_transit','delivered')) as accepted_at,
      max(occurred_at) filter(where status='delivered') as delivered_at
    from public.marketplace_preview_carrier_events c where c.order_id=o.id and c.provider=p_provider
      and c.carrier=o.shipping_carrier and c.tracking_number=o.tracking_number
  ) evidence
  where o.id=p_order and not o.is_official and o.payment_livemode is false
$$;

-- Scan only recent positive carrier evidence. The worker rechecks the Stripe
-- charge, payout schedule, refunds and exact tracking binding before each transfer.
create function public.marketplace_preview_carrier_candidates(p_provider text,p_mode text,p_not_after timestamptz)
returns table(order_id uuid) language sql stable security invoker set search_path='' as $$
  select c.order_id
  from public.marketplace_preview_carrier_events c
  join public.orders o on o.id=c.order_id and o.payment_livemode is false and not o.is_official
  join public.marketplace_preview_allocations a on a.order_id=o.id
  where c.provider=p_provider and c.occurred_at>=now()-interval '14 days' and c.occurred_at<=p_not_after
    and (p_mode='accepted-scan' and c.status in ('accepted','in_transit','delivered') or
      p_mode='delivery-grace' and c.status='delivered')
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

revoke all on function public.marketplace_preview_accept_carrier_event(text,text,uuid,text,text,text,timestamptz),
  public.marketplace_preview_carrier_release_state(uuid,text),
  public.marketplace_preview_carrier_candidates(text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.marketplace_preview_accept_carrier_event(text,text,uuid,text,text,text,timestamptz),
  public.marketplace_preview_carrier_release_state(uuid,text),
  public.marketplace_preview_carrier_candidates(text,text,timestamptz) to service_role;
commit;
