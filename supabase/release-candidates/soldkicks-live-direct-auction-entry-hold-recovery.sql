-- Install after the writer on the reviewed pilot only. Creating an Intent is
-- unfunded: the buyer adapter may not confirm until its exact binding commits.
begin;
alter table soldkicks_auction_direct.entry_attempts
  add column hold_intent_id text unique check(hold_intent_id~'^pi_[A-Za-z0-9]{4,120}$'),
  add column hold_bound_at timestamptz,
  add column cleanup_completed_at timestamptz,
  add column cleanup_next_attempt_at timestamptz,
  add constraint pilot_hold_binding_pair check((hold_intent_id is null)=(hold_bound_at is null)),
  add constraint pilot_hold_cleanup_requires_binding check(cleanup_completed_at is null or hold_intent_id is not null);

create function public.soldkicks_auction_bind_entry_hold_intent(
  p_round uuid,p_buyer uuid,p_consent uuid,p_attempt uuid,p_seller_account text,
  p_customer text,p_method text,p_intent text
) returns boolean language plpgsql security definer set search_path='' as $fn$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  a soldkicks_auction_direct.entry_attempts%rowtype;
  t timestamptz;
begin
  if p_intent is null or p_intent!~'^pi_[A-Za-z0-9]{4,120}$'
    or p_seller_account is distinct from 'acct_1Uk6uMQ6vSdwFPCm' then return false; end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round for update;
  if not found or r.seller_id is distinct from '9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid
    or r.seller_account is distinct from p_seller_account or r.state<>'open' then return false; end if;
  select * into a from soldkicks_auction_direct.entry_attempts
    where round_id=p_round and buyer_id=p_buyer for update;
  t:=clock_timestamp();
  if not found or t>=a.replay_until or t>=r.closes_at or t<r.opened_at or a.cleanup_completed_at is not null
    or row(a.consent_id,a.attempt_key,a.seller_account,a.stripe_customer,a.stripe_method)
       is distinct from row(p_consent,p_attempt,p_seller_account,p_customer,p_method)
    then return false; end if;
  if a.hold_intent_id is not null then return a.hold_intent_id=p_intent; end if;
  update soldkicks_auction_direct.entry_attempts set hold_intent_id=p_intent,hold_bound_at=t
    where round_id=p_round and buyer_id=p_buyer;
  return true;
exception when unique_violation then return false;
end;
$fn$;

-- A recovered release is not enough to enter a bid: the ordinary verified
-- authorization receipt gate remains mandatory, and it must use the bound PI.
create function soldkicks_auction_direct.enforce_pilot_entry_hold_binding()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
  if new.seller_account='acct_1Uk6uMQ6vSdwFPCm' and not exists (
    select 1 from soldkicks_auction_direct.entry_attempts a
    where a.round_id=new.round_id and a.buyer_id=new.buyer_id and a.consent_id=new.consent_id
      and a.seller_account=new.seller_account and a.hold_intent_id=new.intent_id
  ) then raise exception 'Entry verification Intent is not bound'; end if;
  return new;
end;
$fn$;
create trigger pilot_entry_hold_evidence_binding
before insert on soldkicks_auction_direct.entry_evidence
for each row execute function soldkicks_auction_direct.enforce_pilot_entry_hold_binding();

-- Separate from winner discovery. Includes only committed manual verification
-- intents without an ordinary completed receipt, regardless of round state.
create function public.soldkicks_auction_list_entry_hold_cleanup(p_limit integer)
returns jsonb language sql security definer set search_path='' as $fn$
  with next_cleanup as (
    select a.attempt_key from soldkicks_auction_direct.entry_attempts a
    join soldkicks_auction_direct.due_rounds r on r.round_id=a.round_id
    where a.seller_account='acct_1Uk6uMQ6vSdwFPCm'
      and r.seller_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid
      and r.seller_account=a.seller_account and a.hold_intent_id is not null
      and a.hold_bound_at<=clock_timestamp()-interval '2 minutes'
      and a.cleanup_completed_at is null
      and coalesce(a.cleanup_next_attempt_at,a.hold_bound_at)<=clock_timestamp()
      and not exists(select 1 from soldkicks_auction_direct.entry_evidence e
        where e.round_id=a.round_id and e.buyer_id=a.buyer_id and e.intent_id=a.hold_intent_id)
    order by coalesce(a.cleanup_next_attempt_at,a.hold_bound_at),a.attempt_key
    limit greatest(0,least(coalesce(p_limit,0),3))
    for update of a skip locked
  ), leased as (
    update soldkicks_auction_direct.entry_attempts a
      set cleanup_next_attempt_at=clock_timestamp()+interval '2 minutes'
    where a.attempt_key in (select attempt_key from next_cleanup)
    returning a.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('roundId',q.round_id,'buyerId',q.buyer_id,
    'consentId',q.consent_id,'attemptKey',q.attempt_key,'sellerAccount',q.seller_account,
    'customerId',q.stripe_customer,'paymentMethodId',q.stripe_method,'intentId',q.hold_intent_id,
    'entryExpired',q.replay_until<=clock_timestamp())),
    '[]'::jsonb)
  from leased q
$fn$;
create function public.soldkicks_auction_finish_entry_hold_cleanup(p_attempt uuid,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $fn$
begin
  update soldkicks_auction_direct.entry_attempts a
    set cleanup_completed_at=coalesce(a.cleanup_completed_at,clock_timestamp())
  where a.attempt_key=p_attempt and a.hold_intent_id=p_intent
    and a.seller_account='acct_1Uk6uMQ6vSdwFPCm'
    and a.hold_bound_at<=clock_timestamp()-interval '2 minutes'
    and exists(select 1 from soldkicks_auction_direct.due_rounds r where r.round_id=a.round_id
      and r.seller_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid and r.seller_account=a.seller_account);
  return found;
end;
$fn$;

revoke all on function soldkicks_auction_direct.enforce_pilot_entry_hold_binding() from public,anon,authenticated,service_role;
revoke all on function public.soldkicks_auction_bind_entry_hold_intent(uuid,uuid,uuid,uuid,text,text,text,text)
  from public,anon,authenticated,service_role;
revoke all on function public.soldkicks_auction_list_entry_hold_cleanup(integer) from public,anon,authenticated,service_role;
revoke all on function public.soldkicks_auction_finish_entry_hold_cleanup(uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_bind_entry_hold_intent(uuid,uuid,uuid,uuid,text,text,text,text) to service_role;
grant execute on function public.soldkicks_auction_list_entry_hold_cleanup(integer) to service_role;
grant execute on function public.soldkicks_auction_finish_entry_hold_cleanup(uuid,text) to service_role;
commit;
