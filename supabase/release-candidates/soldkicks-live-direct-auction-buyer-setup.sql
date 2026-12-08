-- Dormant LIVE schema candidate only; never apply to the Sandbox. Install
-- after host_preparations. service_role ports use already authenticated actors
-- and trusted, seller-scoped Customer ownership and Stripe SetupIntent proof.
begin;
create table soldkicks_auction_direct.buyer_setup_consent (
  round_id uuid not null references soldkicks_auction_direct.host_preparations(round_id),
  room_id uuid not null,
  buyer_id uuid not null,
  account_id text not null check(account_id ~ '^acct_[A-Za-z0-9]+$'),
  consent_id uuid not null unique default gen_random_uuid(),
  customer_id text not null check(customer_id ~ '^cus_[A-Za-z0-9]+$'),
  session_id text unique check(session_id ~ '^cs_live_[A-Za-z0-9_]+$'),
  setup_intent_id text unique check(setup_intent_id ~ '^seti_[A-Za-z0-9]+$'),
  payment_method_id text check(payment_method_id ~ '^pm_[A-Za-z0-9]+$'),
  state text not null default 'reserved' check(state in ('reserved','session_bound','ready')),
  reserved_at timestamptz not null default clock_timestamp(),
  verified_at timestamptz,
  primary key(round_id,buyer_id),
  check ((state='reserved' and session_id is null and verified_at is null and setup_intent_id is null and payment_method_id is null)
    or (state='session_bound' and session_id is not null and verified_at is null and setup_intent_id is null and payment_method_id is null)
    or (state='ready' and session_id is not null and verified_at is not null and setup_intent_id is not null and payment_method_id is not null))
);
alter table soldkicks_auction_direct.buyer_setup_consent enable row level security;
revoke all on soldkicks_auction_direct.buyer_setup_consent from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.project_buyer_setup(
  r soldkicks_auction_direct.buyer_setup_consent) returns jsonb language sql volatile set search_path='' as $f$
  select jsonb_build_object('roundId',r.round_id,'roomId',r.room_id,'buyerId',r.buyer_id,
    'accountId',r.account_id,'consentId',r.consent_id,'customerId',r.customer_id,
    'sessionId',r.session_id,'paymentMethodId',r.payment_method_id,'state',r.state,
    'mayReplay',clock_timestamp()<r.reserved_at+interval '30 minutes')
$f$;
revoke all on function soldkicks_auction_direct.project_buyer_setup(soldkicks_auction_direct.buyer_setup_consent) from public,anon,authenticated,service_role;

create function public.soldkicks_auction_reserve_buyer_setup(p_room uuid,p_round uuid,p_buyer uuid,p_customer text,p_version text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare h soldkicks_auction_direct.host_preparations%rowtype;
  r soldkicks_auction_direct.buyer_setup_consent%rowtype;
begin
  if p_buyer is null or p_customer is null or p_customer !~ '^cus_[A-Za-z0-9]+$'
    or p_version is distinct from 'soldkicks-direct-auction-card-v1' then return null; end if;
  select * into h from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
  if not found or h.state<>'preparing' or clock_timestamp()>=h.prepare_until or
    p_buyer=h.seller_id or p_buyer not in (h.buyer_a,h.buyer_b) then return null; end if;
  insert into soldkicks_auction_direct.buyer_setup_consent(round_id,room_id,buyer_id,account_id,customer_id)
    values(h.round_id,h.room_id,p_buyer,h.seller_account,p_customer) on conflict(round_id,buyer_id) do nothing;
  select * into r from soldkicks_auction_direct.buyer_setup_consent where round_id=p_round and buyer_id=p_buyer;
  if r.customer_id is distinct from p_customer or r.account_id is distinct from h.seller_account then return null; end if;
  return soldkicks_auction_direct.project_buyer_setup(r);
end
$f$;

create function public.soldkicks_auction_get_buyer_setup(p_room uuid,p_round uuid,p_buyer uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
  select soldkicks_auction_direct.project_buyer_setup(r)
  from soldkicks_auction_direct.buyer_setup_consent r
  join soldkicks_auction_direct.host_preparations h on h.round_id=r.round_id and h.room_id=r.room_id and h.seller_account=r.account_id
  where r.room_id=p_room and r.round_id=p_round and r.buyer_id=p_buyer
    and p_buyer in (h.buyer_a,h.buyer_b) and (h.state='published' and r.state='ready' or h.state='preparing' and clock_timestamp()<h.prepare_until)
$f$;

create function public.soldkicks_auction_bind_buyer_setup(p_room uuid,p_round uuid,p_buyer uuid,p_consent uuid,p_session text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare h soldkicks_auction_direct.host_preparations%rowtype;
begin
  if p_session is null or p_session !~ '^cs_live_[A-Za-z0-9_]+$' then return false; end if;
  select * into h from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
  if not found or h.state<>'preparing' or clock_timestamp()>=h.prepare_until or p_buyer not in (h.buyer_a,h.buyer_b) then return false; end if;
  update soldkicks_auction_direct.buyer_setup_consent set session_id=p_session,state='session_bound'
    where round_id=p_round and room_id=p_room and buyer_id=p_buyer and consent_id=p_consent and account_id=h.seller_account
      and (state='reserved' or (state='session_bound' and session_id=p_session));
  return found;
end
$f$;

create function public.soldkicks_auction_mark_buyer_setup_ready(p_room uuid,p_round uuid,p_buyer uuid,p_consent uuid,
  p_session text,p_setup text,p_method text) returns boolean language plpgsql security definer set search_path='' as $f$
declare h soldkicks_auction_direct.host_preparations%rowtype;
begin
  if p_setup is null or p_setup !~ '^seti_[A-Za-z0-9]+$' or p_method is null or p_method !~ '^pm_[A-Za-z0-9]+$' then return false; end if;
  select * into h from soldkicks_auction_direct.host_preparations where round_id=p_round and room_id=p_room for update;
  if not found or h.state<>'preparing' or clock_timestamp()>=h.prepare_until or p_buyer not in (h.buyer_a,h.buyer_b) then return false; end if;
  update soldkicks_auction_direct.buyer_setup_consent set state='ready',setup_intent_id=p_setup,payment_method_id=p_method,
    verified_at=coalesce(verified_at,clock_timestamp())
    where round_id=p_round and room_id=p_room and buyer_id=p_buyer and consent_id=p_consent
      and session_id=p_session and account_id=h.seller_account
      and (state='session_bound' or (state='ready' and setup_intent_id=p_setup and payment_method_id=p_method));
  return found;
end
$f$;
revoke all on function public.soldkicks_auction_reserve_buyer_setup(uuid,uuid,uuid,text,text),
  public.soldkicks_auction_get_buyer_setup(uuid,uuid,uuid),public.soldkicks_auction_bind_buyer_setup(uuid,uuid,uuid,uuid,text),
  public.soldkicks_auction_mark_buyer_setup_ready(uuid,uuid,uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_reserve_buyer_setup(uuid,uuid,uuid,text,text),
  public.soldkicks_auction_get_buyer_setup(uuid,uuid,uuid),public.soldkicks_auction_bind_buyer_setup(uuid,uuid,uuid,uuid,text),
  public.soldkicks_auction_mark_buyer_setup_ready(uuid,uuid,uuid,uuid,text,text,text) to service_role;
commit;
