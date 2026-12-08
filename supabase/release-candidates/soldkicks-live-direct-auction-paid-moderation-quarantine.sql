-- DORMANT FOLLOW-ON. Never install without matching signed webhook handling
-- for 'quarantined' (ACK without order/release) and an admin incident workflow.
-- Ordered after all canonical #150 candidates. No legacy trigger replacement.
begin;
create table soldkicks_auction_direct.paid_moderation_quarantine(
  round_id uuid primary key references soldkicks_auction_direct.terminal_handoffs(round_id),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_auction_direct.paid_moderation_quarantine enable row level security;
revoke all on soldkicks_auction_direct.paid_moderation_quarantine from public,anon,authenticated,service_role;

-- Prior signed handoff is the immutable record of account/amount/fee/intent and
-- all verified delivery event IDs. Quarantine is an additional durable marker.
-- Deny direct service calls that could later turn a quarantined capture into
-- a shipment after a moderator lifts a restriction. The definer below remains
-- the only order-entry path for this isolated canonical model.
revoke execute on function public.soldkicks_auction_apply_paid_handoff(uuid) from service_role;
create or replace function public.soldkicks_auction_consume_verified_terminal(
  p_round uuid,p_claim uuid,p_event text,p_intent text,p_action text
) returns text language plpgsql security definer set search_path='' as $apply$
declare saved text; paid jsonb; h soldkicks_auction_direct.terminal_handoffs%rowtype;
  r soldkicks_auction_direct.due_rounds%rowtype; trade_allowed boolean;
begin
  saved:=public.soldkicks_auction_queue_verified_terminal(p_round,p_claim,p_event,p_intent,p_action);
  if saved not in ('applied','duplicate') then return 'review'; end if;
  if p_action='zero_capture_relist' then return saved; end if;
  if exists(select 1 from soldkicks_auction_direct.paid_moderation_quarantine q where q.round_id=p_round)
     then return 'quarantined'; end if;
  if exists(select 1 from soldkicks_auction_direct.canonical_orders co where co.round_id=p_round)
     then return 'duplicate'; end if;

  -- Read only after the exact signed terminal contract takes its claim lock.
  -- Lock the listing so an ordinary moderation update cannot move it between
  -- the current row check and order write. Actor bans may arrive concurrently:
  -- also handle a real trigger rejection only if the same predicate is false.
  select * into h from soldkicks_auction_direct.terminal_handoffs where round_id=p_round;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round and state='claimed';
  if not found or row(r.seller_id,r.seller_account) is distinct from row(h.seller_id,h.seller_account)
    then raise exception using errcode='P1008',message='Atomic auction order unavailable'; end if;
  perform 1 from public.sneaker_listings i
    where i.id=r.listing_id and i.seller_id=h.seller_id and i.is_official is false and i.is_dropship is false
      and i.status='active' and i.listing_type='live_auction' for update;
  if not found then raise exception using errcode='P1008',message='Atomic auction order unavailable'; end if;
  trade_allowed:=public.marketplace_listing_allows_new_trade(r.listing_id,h.buyer_id);
  if trade_allowed is distinct from false then
    begin
      paid:=public.soldkicks_auction_apply_paid_handoff(p_round);
    exception when raise_exception then
      if sqlerrm<>'This listing is unavailable' or
         public.marketplace_listing_allows_new_trade(r.listing_id,h.buyer_id) is distinct from false then raise; end if;
      trade_allowed:=false;
    end;
  end if;
  if trade_allowed is false then
    insert into soldkicks_auction_direct.paid_moderation_quarantine(round_id) values(p_round);
    return 'quarantined';
  end if;
  if paid->>'outcome' not in ('applied','duplicate') or paid->>'orderId' is null then
    raise exception using errcode='P1008',message='Atomic auction order unavailable';
  end if;
  return case when paid->>'outcome'='duplicate' then 'duplicate' else 'applied' end;
exception when sqlstate 'P1008' then
  return 'review';
end;
$apply$;
revoke all on function public.soldkicks_auction_consume_verified_terminal(uuid,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_consume_verified_terminal(uuid,uuid,text,text,text) to service_role;
commit;
