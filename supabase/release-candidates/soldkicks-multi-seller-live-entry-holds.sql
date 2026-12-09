-- Separate durable live entry-authorization ledger. No public grants, rollout
-- changes or replacement of a pilot entry attempt. Install after live browser.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
create table soldkicks_auction_direct.multi_live_entry_hold_attempts(
 round_id uuid not null, buyer_id uuid not null,
 attempt_key uuid not null default gen_random_uuid() unique,
 consent_id uuid not null references soldkicks_auction_direct.multi_live_buyer_proofs(consent_id),
 seller_account text not null, customer_id text not null, method_id text not null,
 intent_id text unique check(intent_id~'^pi_[A-Za-z0-9]{4,120}$'),
 reserved_at timestamptz not null,
 confirm_guard_until timestamptz not null check(confirm_guard_until>reserved_at),
 finished_at timestamptz check(finished_at is null or (finished_at>=reserved_at and intent_id is not null)),
 primary key(round_id,buyer_id),
 foreign key(round_id,buyer_id) references soldkicks_auction_direct.multi_live_buyer_proofs(round_id,buyer_id)
);
alter table soldkicks_auction_direct.multi_live_entry_hold_attempts enable row level security;
revoke all on soldkicks_auction_direct.multi_live_entry_hold_attempts from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.multi_live_entry_hold_row(x soldkicks_auction_direct.multi_live_entry_hold_attempts)
returns jsonb language sql stable set search_path='' as $f$
 select jsonb_build_object('roundId',x.round_id,'buyerId',x.buyer_id,'attemptKey',x.attempt_key,
  'consentId',x.consent_id,'sellerAccount',x.seller_account,'customerId',x.customer_id,
  'paymentMethodId',x.method_id,'intentId',x.intent_id,'confirmUntil',x.confirm_guard_until,
  'entryExpired',statement_timestamp()>=x.confirm_guard_until)
$f$;

create function public.soldkicks_auction_multi_live_reserve_entry_hold(p_round uuid,p_buyer uuid)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare r soldkicks_auction_direct.multi_live_rounds;
 b soldkicks_auction_direct.multi_live_buyer_proofs;
 x soldkicks_auction_direct.multi_live_entry_hold_attempts; t timestamptz;
begin
 if not soldkicks_auction_direct.multi_live_browser_enabled()
   or not soldkicks_auction_direct.multi_seller_verified(p_buyer)
   or public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','scheduler') is distinct from
     jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','scheduler')
 then return null; end if;
 select * into r from soldkicks_auction_direct.multi_live_rounds where round_id=p_round and state='open' for update;
 t:=clock_timestamp();
 if not found or r.seller_id=p_buyer or r.closes_at<=t+interval '10 seconds' or
    not public.marketplace_listing_allows_new_trade(r.listing_id,p_buyer) then return null; end if;
 select * into b from soldkicks_auction_direct.multi_live_buyer_proofs where round_id=p_round and buyer_id=p_buyer and seller_account=r.seller_account;
 if not found then return null; end if;
 insert into soldkicks_auction_direct.multi_live_entry_hold_attempts
 (round_id,buyer_id,consent_id,seller_account,customer_id,method_id,reserved_at,confirm_guard_until)
 values(p_round,p_buyer,b.consent_id,b.seller_account,b.customer_id,b.method_id,t,least(t+interval '45 seconds',r.closes_at-interval '5 seconds'))
 on conflict(round_id,buyer_id) do nothing;
 select * into x from soldkicks_auction_direct.multi_live_entry_hold_attempts where round_id=p_round and buyer_id=p_buyer;
 return soldkicks_auction_direct.multi_live_entry_hold_row(x);
end;
$f$;

create function public.soldkicks_auction_multi_live_bind_entry_hold(p_round uuid,p_buyer uuid,p_attempt uuid,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
 if not soldkicks_auction_direct.multi_live_browser_enabled()
  or not soldkicks_auction_direct.multi_seller_verified(p_buyer)
  or public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','scheduler') is distinct from
     jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','scheduler')
 then return false; end if;
 -- The stock-release path locks this same round; either it sees the bound
 -- unfinished hold or this operation observes closure and refuses a confirm.
 perform 1 from soldkicks_auction_direct.multi_live_rounds r where r.round_id=p_round and r.state='open'
   and r.closes_at>clock_timestamp() and public.marketplace_listing_allows_new_trade(r.listing_id,p_buyer) for update;
 if not found then return false; end if;
 update soldkicks_auction_direct.multi_live_entry_hold_attempts h set intent_id=p_intent
 where h.round_id=p_round and h.buyer_id=p_buyer and h.attempt_key=p_attempt and p_intent is not null
  and (h.intent_id is null or h.intent_id=p_intent)
  and h.confirm_guard_until>clock_timestamp() and h.finished_at is null;
 return found;
exception when unique_violation or check_violation then return false;
end;
$f$;

create function soldkicks_auction_direct.multi_live_entry_hold_cleanup_due()
returns boolean language sql stable set search_path='' as $f$
 select exists(select 1 from soldkicks_auction_direct.multi_live_entry_hold_attempts
 where intent_id is not null and finished_at is null and confirm_guard_until<=statement_timestamp())
$f$;
create function soldkicks_auction_direct.multi_live_entry_holds_unsettled(p_round uuid)
returns boolean language sql stable set search_path='' as $f$
 select exists(select 1 from soldkicks_auction_direct.multi_live_entry_hold_attempts
 where round_id=p_round and intent_id is not null and finished_at is null)
$f$;
revoke all on function soldkicks_auction_direct.multi_live_entry_hold_row(soldkicks_auction_direct.multi_live_entry_hold_attempts),
 soldkicks_auction_direct.multi_live_entry_hold_cleanup_due(),
 soldkicks_auction_direct.multi_live_entry_holds_unsettled(uuid) from public,anon,authenticated,service_role;

create function public.soldkicks_auction_multi_live_list_entry_hold_cleanup(p_limit integer)
returns jsonb language sql stable security definer set search_path='' as $f$
 select coalesce(jsonb_agg(v), '[]'::jsonb) from (
 select soldkicks_auction_direct.multi_live_entry_hold_row(h) v
 from soldkicks_auction_direct.multi_live_entry_hold_attempts h
 where h.intent_id is not null and h.finished_at is null and h.confirm_guard_until<=statement_timestamp()
 order by h.confirm_guard_until,h.attempt_key limit case when p_limit between 1 and 3 then p_limit else 0 end
 ) x
$f$;

create function public.soldkicks_auction_multi_live_finish_entry_hold_cleanup(p_attempt uuid,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
 -- Trusted Stripe-read callers only. This marks cleanup, not bid eligibility.
 update soldkicks_auction_direct.multi_live_entry_hold_attempts set finished_at=coalesce(finished_at,clock_timestamp())
 where attempt_key=p_attempt and intent_id=p_intent;
 return found;
end;
$f$;
do $grant$ declare sig text;
begin
 foreach sig in array array['reserve_entry_hold(uuid,uuid)','bind_entry_hold(uuid,uuid,uuid,text)',
 'list_entry_hold_cleanup(integer)','finish_entry_hold_cleanup(uuid,text)'] loop
 execute 'revoke all on function public.soldkicks_auction_multi_live_'||sig||' from public,anon,authenticated,service_role';
 execute 'grant execute on function public.soldkicks_auction_multi_live_'||sig||' to service_role';
 end loop;
end;
$grant$;
commit;
