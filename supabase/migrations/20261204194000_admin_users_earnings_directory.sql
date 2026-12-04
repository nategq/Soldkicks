-- The public/owner profile grants never include this admin-only reporting data.
-- This view reads order records; it does not change payment or payout state.
create view public.admin_directory_paid_orders with (security_invoker=true) as
with candidates as (
  select o.id,o.buyer_id,o.seller_id,o.is_official,o.amount_cents,o.fee_cents,
    case
      -- An in-app refund case only creates and records full-order refunds.
      when r.status='Refunded' and r.refund_id ~ '^re_[A-Za-z0-9]+$' then o.amount_cents
      -- Do not assume submitted, ambiguous, or in-flight refunds are zero.
      when r.status is not null and (r.status<>'Declined' or r.refund_id is not null) then null
      -- The Official ledger records succeeded refunds, including partial ones.
      when o.is_official and d.payment_intent_id ~ '^pi_[A-Za-z0-9]+$'
        and d.refunded_cents between 0 and o.amount_cents then d.refunded_cents
      when o.is_official then null
      -- No refund is recorded against this independent order. This is an
      -- estimate, not a reconciliation with Stripe dashboard activity.
      when o.fee_cents between 0 and o.amount_cents then 0
      else null
    end as known_refunded_cents
  from public.orders o
  left join public.refund_cases r on r.order_id=o.id
  left join public.official_order_details d on o.is_official and d.order_id=o.id
  where o.status in ('paid','awaiting_shipment','shipped','delivered')
    and o.buyer_id<>o.seller_id
    and (
      (o.payment_livemode is distinct from false and o.stripe_session_id ~ '^cs_live_[A-Za-z0-9]+$')
      or (o.payment_livemode is true and o.stripe_session_id is null and o.stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]+$')
    )
)
select id,buyer_id,seller_id,is_official,amount_cents,
  amount_cents-known_refunded_cents as buyer_spend_cents,
  case
    when is_official or known_refunded_cents is null then null
    when known_refunded_cents=amount_cents then 0
    when known_refunded_cents=0 then amount_cents-fee_cents
    -- Never assume how a partial independent refund reversed transfer/fees.
    else null
  end as seller_proceeds_cents,
  case
    when is_official or known_refunded_cents is null then null
    when known_refunded_cents=amount_cents then 0
    when known_refunded_cents=0 then fee_cents
    else null
  end as platform_fee_cents
from candidates;

revoke all on public.admin_directory_paid_orders from public,anon,authenticated;
grant select on public.admin_directory_paid_orders to service_role;

create function public.admin_users_earnings_directory(
  p_filter text,p_limit integer,p_offset integer,p_user uuid default null
) returns jsonb
language sql stable security definer set search_path='' as $$
  with paid as materialized (
    select * from public.admin_directory_paid_orders o
    where p_user is null or o.buyer_id=p_user or o.seller_id=p_user
  ), buyers as (
    select buyer_id,count(*) orders,sum(amount_cents) gross,sum(buyer_spend_cents) spend,
      count(*) filter(where buyer_spend_cents is null) incomplete
    from paid group by buyer_id
  ), sellers as (
    select seller_id,count(*) orders,sum(amount_cents) gross,sum(seller_proceeds_cents) proceeds,
      sum(platform_fee_cents) fees,count(*) filter(where seller_proceeds_cents is null) incomplete
    from paid where not is_official group by seller_id
  ), profiles as (
    select p.id,p.username,(u.email_confirmed_at is not null) as account_verified,
      p.seller_verified,p.is_top_seller,
      (p.seller_verified or p.stripe_account_id is not null or p.stripe_preview_account_id is not null
        or s.orders is not null or exists (
          select 1 from public.sneaker_listings i where i.seller_id=p.id
        )) as is_seller,
      (b.orders is not null or exists (select 1 from public.bids bid where bid.bidder_id=p.id)) as buyer_activity,
      case
        when p.stripe_account_id is not null and p.seller_verified then 'linked-verified'
        when p.stripe_account_id is not null then 'linked-unverified'
        when p.stripe_preview_account_id is not null then 'sandbox-only'
        else 'not-linked'
      end as payout_status,
      coalesce(s.orders,0) as seller_orders,coalesce(s.gross,0) as seller_gross_cents,
      coalesce(s.proceeds,0) as seller_proceeds_cents,coalesce(s.fees,0) as platform_fee_cents,
      coalesce(s.incomplete,0) as seller_incomplete,
      coalesce(b.orders,0) as buyer_orders,coalesce(b.gross,0) as buyer_gross_cents,
      coalesce(b.spend,0) as buyer_spend_cents,coalesce(b.incomplete,0) as buyer_incomplete
    from public.marketplace_profiles p
    left join auth.users u on u.id=p.id
    left join sellers s on s.seller_id=p.id
    left join buyers b on b.buyer_id=p.id
    where p_user is null or p.id=p_user
  ), ranked as materialized (
    select *,is_seller as seller_role,(not is_seller or buyer_activity) as buyer_role,
      case when p_filter='buyers' or not is_seller then buyer_spend_cents else seller_proceeds_cents end as rank_cents
    from profiles
    where p_filter='all' or (p_filter='sellers' and is_seller)
      or (p_filter='buyers' and (not is_seller or buyer_activity))
  ), page as (
    select * from ranked
    order by rank_cents desc,username asc,id asc
    limit least(50,greatest(1,coalesce(p_limit,20))) offset greatest(0,coalesce(p_offset,0))
  )
  select jsonb_build_object(
    'total',(select count(*) from ranked),
    'rows',coalesce((select jsonb_agg(to_jsonb(page)-'rank_cents'-'buyer_activity'-'is_seller'
      order by rank_cents desc,username asc,id asc) from page),'[]'::jsonb)
  )
$$;

revoke all on function public.admin_users_earnings_directory(text,integer,integer,uuid) from public,anon,authenticated;
grant execute on function public.admin_users_earnings_directory(text,integer,integer,uuid) to service_role;

create index if not exists admin_directory_bid_history on public.bids (bidder_id,created_at desc,id desc);
create index if not exists admin_directory_room_history on public.live_streams (seller_id,created_at desc,id desc);
