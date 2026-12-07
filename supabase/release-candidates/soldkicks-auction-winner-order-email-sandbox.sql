-- Only SoldKicks uorfkmptxsgwdkezacyc, after the isolated winner order migration.
begin;
do $$ begin
 if to_regclass('soldkicks_winner_qa.notice_outbox') is null or to_regclass('soldkicks_direct_qa.fixtures') is null
 then raise exception 'Missing isolated SoldKicks order notice fixtures'; end if;
end $$;

create table soldkicks_winner_qa.email_qa_delivery(
 order_id uuid not null, kind text not null, fingerprint text not null check(fingerprint ~ '^[0-9a-f]{64}$'),
 first_attempt_at timestamptz not null default clock_timestamp(), lease uuid not null, lease_expires timestamptz not null,
 attempts integer not null check(attempts between 1 and 3),
 provider_id uuid unique, accepted_at timestamptz,
 check((provider_id is null)=(accepted_at is null)),
 primary key(order_id,kind),
 foreign key(order_id,kind) references soldkicks_winner_qa.notice_outbox(order_id,kind)
);
alter table soldkicks_winner_qa.email_qa_delivery enable row level security;
revoke all on soldkicks_winner_qa.email_qa_delivery from public,anon,authenticated,service_role;

create function public.soldkicks_winner_order_email_qa(op text,arg jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 oid uuid := (arg->>'orderId')::uuid; buyer uuid := (arg->>'buyerId')::uuid; seller uuid := (arg->>'sellerId')::uuid;
 notice_kind text := arg->>'kind'; payload_hash text := arg->>'fingerprint';
 current_lease uuid; stripe_amount int; delivery soldkicks_winner_qa.email_qa_delivery;
 moment timestamptz := clock_timestamp();
begin
 if buyer is null or seller is null or buyer=seller then return null; end if;
 select o.amount_cents into stripe_amount
 from public.orders o
 join soldkicks_winner_qa.paid_orders po on po.order_id=o.id and po.intent_id=o.stripe_payment_intent_id
 join soldkicks_winner_qa.rounds r on r.id=po.round_id and r.intent_id=po.intent_id
 join soldkicks_winner_qa.order_snapshots s on s.round_id=r.id and s.bid_id=r.top_bid and s.buyer_id=o.buyer_id
 join soldkicks_winner_qa.order_fixtures f on f.round_id=r.id and f.listing_id=o.listing_id
 join soldkicks_winner_qa.bids b on b.round_id=r.id and b.id=r.top_bid and b.buyer_id=o.buyer_id
 where o.id=oid and o.buyer_id=buyer and o.seller_id=seller and r.seller_id=seller and r.seller_account=o.stripe_account_id
  and o.payment_livemode is false and not o.is_official and not o.is_dropship and o.stripe_session_id is null
  and o.status in ('paid','awaiting_shipment','shipped','delivered')
  and r.state='paid' and b.amount_cents=o.amount_cents and ((b.amount_cents*7+50)/100)=o.fee_cents
  and exists(select 1 from soldkicks_winner_qa.notice_outbox n where n.order_id=oid and n.kind='buyer-order-paid' and n.recipient_id=buyer)
  and exists(select 1 from soldkicks_winner_qa.notice_outbox n where n.order_id=oid and n.kind='seller-new-sale' and n.recipient_id=seller);
 if not found then return null; end if;
 if op='lookup' then
   return jsonb_build_object('id',oid,'buyer_id',buyer,'seller_id',seller,'amount_cents',stripe_amount);
 end if;
 if notice_kind is null or notice_kind not in ('buyer-order-paid','seller-new-sale') then return null; end if;
 if op='reserve' then
   if coalesce(payload_hash,'') !~ '^[0-9a-f]{64}$' then return null; end if;
   current_lease:=gen_random_uuid();
   insert into soldkicks_winner_qa.email_qa_delivery(order_id,kind,fingerprint,lease,lease_expires,attempts)
     values(oid,notice_kind,payload_hash,current_lease,moment+interval '90 seconds',1)
   on conflict do nothing;
   if found then return jsonb_build_object('state','claimed','lease',current_lease); end if;
   select * into delivery from soldkicks_winner_qa.email_qa_delivery
     where order_id=oid and kind=notice_kind for update;
   if delivery.fingerprint is distinct from payload_hash then return jsonb_build_object('state','payload_conflict'); end if;
   if delivery.accepted_at is not null then return jsonb_build_object('state','already_accepted'); end if;
   if delivery.first_attempt_at<moment-interval '12 hours' or delivery.attempts>=3
     then return jsonb_build_object('state','reconcile'); end if;
   if delivery.lease_expires>moment then return jsonb_build_object('state','in_progress'); end if;
   update soldkicks_winner_qa.email_qa_delivery set lease=current_lease,lease_expires=moment+interval '90 seconds',attempts=attempts+1
     where order_id=oid and kind=notice_kind;
   return jsonb_build_object('state','claimed','lease',current_lease);
 elsif op='mark' then
   if arg->>'providerId' is null or arg->>'lease' is null then return 'false'::jsonb; end if;
   update soldkicks_winner_qa.email_qa_delivery set provider_id=(arg->>'providerId')::uuid,accepted_at=moment
     where order_id=oid and kind=notice_kind and lease=(arg->>'lease')::uuid and accepted_at is null;
   return to_jsonb(found);
 end if;
 return null;
end $$;

revoke all on function public.soldkicks_winner_order_email_qa(text,jsonb) from public,anon,authenticated;
grant execute on function public.soldkicks_winner_order_email_qa(text,jsonb) to service_role;
commit;
