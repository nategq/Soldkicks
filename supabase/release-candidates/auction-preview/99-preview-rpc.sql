create function public.soldkicks_auction_preview_assert_scope(p_host uuid,p_account text,p_buyers uuid[])
returns jsonb language sql stable security definer set search_path='' as $s$
 select jsonb_build_object('state','sandbox_verified','databaseRef',a.database_ref)
 from soldkicks_auction_preview.scope a
 where a.singleton and not a.livemode and a.host=p_host and a.seller_account=p_account
   and cardinality(p_buyers)=2 and a.buyers @> p_buyers and p_buyers @> a.buyers
   and soldkicks_auction_preview.host_legacy_fences_ready()
   and to_regprocedure('public.soldkicks_auction_preview_consume_verified_terminal(uuid,uuid,text,text,text)') is not null
   and to_regprocedure('public.soldkicks_auction_preview_save_actor_shipping(uuid,uuid,uuid,uuid,text,jsonb)') is not null
$s$;
create function public.soldkicks_auction_preview_check_room_access(
 p_room uuid,p_actor uuid,p_host uuid,p_account text,p_action text
) returns boolean language sql stable security definer set search_path='' as $f$
 select exists(select 1 from soldkicks_auction_preview.scope s join soldkicks_auction_preview.live_streams r on r.seller_id=s.host
  where s.host=p_host and s.seller_account=p_account and r.id=p_room and r.moderation_ended_at is null
    and soldkicks_auction_preview.marketplace_account_is_banned(p_actor) is false
    and ((p_actor=s.host and p_action in ('view','status','open_broadcast','end_broadcast','start','prepare','cancel')
        and r.status in ('preparing','live') and (r.status='live' or p_action in ('open_broadcast','status')))
    or (p_actor=any(s.buyers) and p_action in ('view','shipping','setup','verify','bid') and r.status='live' and
      soldkicks_auction_preview.actor_room_matches(p_room,p_actor,p_host,p_account))))
$f$;
create function public.soldkicks_auction_preview_pilot_host(
 p_room uuid,p_actor uuid,p_host uuid,p_account text,p_operation text,p_round uuid default null,
 p_listing uuid default null,p_opening int default null
) returns jsonb language sql volatile security definer set search_path='' as $f$
 select soldkicks_auction_preview.kernel_pilot_host(p_operation,p_actor,p_account,p_room,p_round,p_listing,p_opening,
   case when p_operation='open_broadcast' then s.buyers[1] end,case when p_operation='open_broadcast' then s.buyers[2] end)
 from soldkicks_auction_preview.scope s where p_actor=s.host and s.host=p_host and p_account=s.seller_account
   and public.soldkicks_auction_preview_check_room_access(p_room,p_actor,p_host,p_account,p_operation)
$f$;
create function public.soldkicks_auction_preview_get_buyer_setup(p_room uuid,p_round uuid,p_buyer uuid,p_account text)
returns jsonb language sql stable security definer set search_path='' as $f$
 select soldkicks_auction_preview.kernel_get_buyer_setup(p_room,p_round,p_buyer)
 from soldkicks_auction_preview.scope s where s.seller_account=p_account and
   public.soldkicks_auction_preview_check_room_access(p_room,p_buyer,s.host,p_account,'verify')
$f$;
create function public.soldkicks_auction_preview_reserve_buyer_setup(
 p_room uuid,p_round uuid,p_buyer uuid,p_account text,p_customer text,p_version text
) returns jsonb language sql volatile security definer set search_path='' as $f$
 select soldkicks_auction_preview.kernel_reserve_buyer_setup(p_room,p_round,p_buyer,p_customer,p_version)
 from soldkicks_auction_preview.scope s where s.seller_account=p_account and
   public.soldkicks_auction_preview_check_room_access(p_room,p_buyer,s.host,p_account,'setup')
$f$;
create function public.soldkicks_auction_preview_bind_buyer_setup(
 p_room uuid,p_round uuid,p_buyer uuid,p_account text,p_consent uuid,p_session text
) returns boolean language sql volatile security definer set search_path='' as $f$
 select coalesce((select soldkicks_auction_preview.kernel_bind_buyer_setup(p_room,p_round,p_buyer,p_consent,p_session)
 from soldkicks_auction_preview.scope s where s.seller_account=p_account and
   public.soldkicks_auction_preview_check_room_access(p_room,p_buyer,s.host,p_account,'setup')),false)
$f$;
create function public.soldkicks_auction_preview_mark_buyer_setup_ready(
 p_room uuid,p_round uuid,p_buyer uuid,p_account text,p_consent uuid,p_session text,p_setup_intent text,p_method text
) returns boolean language sql volatile security definer set search_path='' as $f$
 select coalesce((select soldkicks_auction_preview.kernel_mark_buyer_setup_ready(p_room,p_round,p_buyer,p_consent,p_session,p_setup_intent,p_method)
 from soldkicks_auction_preview.scope s where s.seller_account=p_account and
   public.soldkicks_auction_preview_check_room_access(p_room,p_buyer,s.host,p_account,'verify')),false)
$f$;
create function public.soldkicks_auction_preview_read_buyer_consent(p_round uuid,p_buyer uuid,p_seller_account text)
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('roundId',c.round_id,'buyerId',c.buyer_id,'sellerAccount',c.account_id,
   'acceptedPaymentTerms',true,'consentId',c.consent_id,'customerId',c.customer_id,'paymentMethodId',c.payment_method_id)
 from soldkicks_auction_preview.buyer_setup_consent c
 join soldkicks_auction_preview.host_preparations p on p.round_id=c.round_id and p.room_id=c.room_id and p.seller_account=c.account_id
 join soldkicks_auction_preview.scope s on s.host=p.seller_id and s.seller_account=c.account_id
 where c.round_id=p_round and c.buyer_id=p_buyer and c.account_id=p_seller_account
   and c.state='ready' and p.state='published' and c.buyer_id=any(s.buyers)
   and public.soldkicks_auction_preview_has_buyer_shipping(c.room_id,c.round_id,c.buyer_id,c.consent_id)
   and public.soldkicks_auction_preview_check_room_access(c.room_id,c.buyer_id,s.host,c.account_id,'bid')
$f$;

-- Winner-only order discovery for a private Preview receipt route. The
-- browser never receives the separate receipt evidence RPC metadata as JSON.
create function public.soldkicks_auction_preview_read_buyer_receipt_order(p_room uuid,p_round uuid,p_buyer uuid)
returns uuid language sql stable security definer set search_path='' as $receipt$
 select o.order_id from soldkicks_auction_preview.canonical_orders o
 join soldkicks_auction_preview.due_rounds r on r.round_id=o.round_id
 join soldkicks_auction_preview.scope s on s.host=r.seller_id and s.seller_account=r.seller_account
 where r.room_id=p_room and r.round_id=p_round and p_buyer=any(s.buyers)
   and public.soldkicks_auction_preview_buyer_receipt_evidence(o.order_id,p_buyer) is not null
$receipt$;

-- Private kernel functions must not be directly executable by service_role.
revoke all on all functions in schema soldkicks_auction_preview from public,anon,authenticated,service_role;
do $acl$
declare q record;
begin
 for q in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname like 'soldkicks\_auction\_preview\_%' escape '\'
 loop
   execute format('revoke all on function %s from public,anon,authenticated',q.sig);
   if q.sig::text~'(_assert_scope|_check_room_access|_pilot_host|_get_buyer_setup|_reserve_buyer_setup|_bind_buyer_setup|_mark_buyer_setup_ready|_read_buyer_consent|_read_buyer_receipt_order)\(' then
     execute format('grant execute on function %s to service_role',q.sig);
   end if;
 end loop;
end;
$acl$;
