-- Staged live writer substrate. Separate from the single-pilot ledger.
-- No Stripe key, cron, terminal writer, order, stock release or automatic enablement.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
create table soldkicks_auction_direct.multi_live_writer_control(
 singleton boolean primary key check(singleton), intake_open boolean not null default false
);
insert into soldkicks_auction_direct.multi_live_writer_control(singleton) values(true);
create table soldkicks_auction_direct.multi_live_buyer_proofs(
 round_id uuid not null references soldkicks_auction_direct.multi_seller_round_admissions_v1(round_id),
 buyer_id uuid not null references public.marketplace_profiles(id),
 consent_id uuid not null unique,
 seller_account text not null,
 customer_id text not null check(customer_id~'^cus_[A-Za-z0-9]{4,120}$'),
 setup_id text not null unique check(setup_id~'^seti_[A-Za-z0-9]{4,120}$'),
 method_id text not null check(method_id~'^pm_[A-Za-z0-9]{4,120}$'),
 shipping jsonb not null check(soldkicks_auction_direct.order_address_ok(shipping)),
 created_at timestamptz not null default clock_timestamp(),
 primary key(round_id,buyer_id)
);
create table soldkicks_auction_direct.multi_live_rounds(
 round_id uuid primary key references soldkicks_auction_direct.multi_seller_round_admissions_v1(round_id),
 room_id uuid not null references public.live_streams(id), listing_id uuid not null references public.sneaker_listings(id),
 seller_id uuid not null, seller_account text not null,
 opening_cents integer not null, increment_cents integer not null,
 opened_at timestamptz not null, closes_at timestamptz not null check(closes_at=opened_at+interval '5 minutes'),
 state text not null default 'open' check(state in ('open','claimed','no_bid')),
 foreign key(seller_id,seller_account) references soldkicks_auction_direct.multi_seller_bindings(seller_id,account_id)
);
create table soldkicks_auction_direct.multi_live_stock_locks(
 listing_id uuid primary key references public.sneaker_listings(id),
 round_id uuid not null unique references soldkicks_auction_direct.multi_live_rounds(round_id)
);
create table soldkicks_auction_direct.multi_live_entry_proofs(
 round_id uuid not null,buyer_id uuid not null,intent_id text not null unique check(intent_id~'^pi_[A-Za-z0-9]{4,120}$'),
 primary key(round_id,buyer_id),
 foreign key(round_id,buyer_id) references soldkicks_auction_direct.multi_live_buyer_proofs(round_id,buyer_id),
 foreign key(round_id) references soldkicks_auction_direct.multi_live_rounds(round_id)
);
create table soldkicks_auction_direct.multi_live_bids(
 bid_id uuid primary key,round_id uuid not null,buyer_id uuid not null,
 amount_cents integer not null check(amount_cents between 500 and 1000000),
 accepted_at timestamptz not null default clock_timestamp(),
 foreign key(round_id,buyer_id) references soldkicks_auction_direct.multi_live_entry_proofs(round_id,buyer_id)
);
create index multi_live_bid_winner on soldkicks_auction_direct.multi_live_bids(round_id,amount_cents desc);
create table soldkicks_auction_direct.multi_live_claims(
 round_id uuid primary key references soldkicks_auction_direct.multi_live_rounds(round_id),
 claim_key uuid not null unique default gen_random_uuid(),bid_id uuid not null unique references soldkicks_auction_direct.multi_live_bids(bid_id),
 buyer_id uuid not null,consent_id uuid not null references soldkicks_auction_direct.multi_live_buyer_proofs(consent_id),
 amount_cents integer not null check(amount_cents between 500 and 1000000),
 fee_cents integer generated always as ((amount_cents*7+50)/100) stored,
 intent_id text unique check(intent_id~'^pi_[A-Za-z0-9]{4,120}$'),
 foreign key(round_id,buyer_id) references soldkicks_auction_direct.multi_live_buyer_proofs(round_id,buyer_id)
);
create table soldkicks_auction_direct.multi_live_attempts(
 round_id uuid not null references soldkicks_auction_direct.multi_live_claims(round_id),
 lane text not null check(lane in ('create','confirm')), request_key text not null unique,
 intent_id text,
 expires_at timestamptz not null,primary key(round_id,lane)
);
do $private$
declare n text;
begin
 for n in select tablename from pg_tables where schemaname='soldkicks_auction_direct' and starts_with(tablename,'multi_live_') loop
   execute format('alter table soldkicks_auction_direct.%I enable row level security',n);
   execute format('revoke all on soldkicks_auction_direct.%I from public,anon,authenticated,service_role',n);
 end loop;
end;
$private$;
create function soldkicks_auction_direct.multi_live_retain()
returns trigger language plpgsql set search_path='' as $f$
begin raise exception 'Retain the immutable multi-seller evidence'; end;
$f$;
create trigger multi_live_proof_retain before update or delete on soldkicks_auction_direct.multi_live_buyer_proofs
 for each row execute function soldkicks_auction_direct.multi_live_retain();
create trigger multi_live_stock_retain before update or delete on soldkicks_auction_direct.multi_live_stock_locks
 for each row execute function soldkicks_auction_direct.multi_live_retain();

create trigger multi_live_entry_retain before update or delete on soldkicks_auction_direct.multi_live_entry_proofs
 for each row execute function soldkicks_auction_direct.multi_live_retain();
create trigger multi_live_bid_retain before update or delete on soldkicks_auction_direct.multi_live_bids
 for each row execute function soldkicks_auction_direct.multi_live_retain();
create function soldkicks_auction_direct.multi_live_state_fence()
returns trigger language plpgsql set search_path='' as $f$
begin
 if tg_op='DELETE' then raise exception 'Retain independent auction history'; end if;
 if tg_table_name='multi_live_rounds' then
   if (to_jsonb(new)-'state') is distinct from (to_jsonb(old)-'state') or old.state<>'open'
      or new.state not in ('claimed','no_bid') then raise exception 'Independent round is immutable'; end if;
 elsif (to_jsonb(new)-array['intent_id','fee_cents']) is distinct from (to_jsonb(old)-array['intent_id','fee_cents']) or old.intent_id is not null
    or new.intent_id is null then raise exception 'Independent winner claim is immutable'; end if;
 return new;
end;
$f$;
create trigger multi_live_round_fence before update or delete on soldkicks_auction_direct.multi_live_rounds
 for each row execute function soldkicks_auction_direct.multi_live_state_fence();
create trigger multi_live_claim_fence before update or delete on soldkicks_auction_direct.multi_live_claims
 for each row execute function soldkicks_auction_direct.multi_live_state_fence();
create function soldkicks_auction_direct.multi_live_no_late_retire()
returns trigger language plpgsql security definer set search_path='' as $f$
begin
 if exists(select 1 from soldkicks_auction_direct.multi_live_rounds where round_id=old.round_id)
  then raise exception 'An admitted auction needs a verified terminal disposition'; end if;
 return new;
end;
$f$;
create trigger multi_live_no_late_retire before update of retired_at on soldkicks_auction_direct.multi_seller_round_admissions_v1
 for each row execute function soldkicks_auction_direct.multi_live_no_late_retire();
revoke all on function soldkicks_auction_direct.multi_live_state_fence(),soldkicks_auction_direct.multi_live_no_late_retire()
 from public,anon,authenticated,service_role;

-- Until a signed terminal bridge replaces this permanent fence, a reservation
-- cannot be sold, edited, deleted, released, or diverted into another lane.
create function soldkicks_auction_direct.multi_live_block_stock_write()
returns trigger language plpgsql security definer set search_path='' as $f$
declare item uuid;
begin
 if tg_table_name='sneaker_listings' then item:=old.id;
 elsif tg_table_name='live_streams' then item:=new.pinned_listing_id;
 else item:=new.listing_id; end if;
 if item is null then return new; end if;
 if tg_table_name<>'sneaker_listings' then
  perform 1 from public.sneaker_listings where id=item and listing_type='live_auction' and not is_official and not is_dropship for update;
 end if;
 if exists(select 1 from soldkicks_auction_direct.multi_live_stock_locks where listing_id=item) then
  raise exception 'Inventory is reserved in the independent auction ledger';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end;
$f$;
revoke all on function soldkicks_auction_direct.multi_live_retain(),soldkicks_auction_direct.multi_live_block_stock_write()
 from public,anon,authenticated,service_role;
create trigger multi_live_stock_listing before update of seller_id,status,listing_type,is_official,is_dropship,stream_id or delete on public.sneaker_listings
 for each row execute function soldkicks_auction_direct.multi_live_block_stock_write();
create trigger multi_live_stock_pin before insert or update of pinned_listing_id on public.live_streams
 for each row execute function soldkicks_auction_direct.multi_live_block_stock_write();
create trigger multi_live_stock_order before insert or update of listing_id,stripe_session_id,stripe_payment_intent_id,status on public.orders
 for each row execute function soldkicks_auction_direct.multi_live_block_stock_write();
create trigger multi_live_stock_bid before insert or update of listing_id on public.bids
 for each row execute function soldkicks_auction_direct.multi_live_block_stock_write();
create trigger multi_live_stock_hold before insert or update of listing_id on public.live_bid_holds
 for each row execute function soldkicks_auction_direct.multi_live_block_stock_write();

-- Transport attestation CANNOT be flipped by configuration. A later reviewed
-- signed terminal/release migration must explicitly replace this function.
create function public.soldkicks_auction_multi_live_assert_scope(p_platform text,p_purpose text)
returns jsonb language sql immutable security definer set search_path='' as $$ select null::jsonb $$;
create function soldkicks_auction_direct.multi_live_stock_fences_ready()
returns boolean language sql stable set search_path='' as $f$
 select (select count(*) from pg_trigger t where t.tgfoid='soldkicks_auction_direct.multi_live_block_stock_write()'::regprocedure
    and t.tgenabled in ('O','A') and (t.tgrelid,t.tgname) in
      (('public.sneaker_listings'::regclass,'multi_live_stock_listing'),('public.live_streams'::regclass,'multi_live_stock_pin'),
       ('public.orders'::regclass,'multi_live_stock_order'),('public.bids'::regclass,'multi_live_stock_bid'),
       ('public.live_bid_holds'::regclass,'multi_live_stock_hold')))=5
$f$;
create function soldkicks_auction_direct.multi_live_enabled()
returns boolean language sql stable set search_path='' as $f$
 select soldkicks_auction_direct.multi_live_stock_fences_ready()
   and exists(select 1 from soldkicks_auction_direct.multi_live_writer_control where intake_open)
$f$;
revoke all on function soldkicks_auction_direct.multi_live_stock_fences_ready(),soldkicks_auction_direct.multi_live_enabled()
 from public,anon,authenticated,service_role;

-- Called only by a trusted server after checking the exact signed-in buyer,
-- live seller-scoped SetupIntent and card, versioned consent, and private address.
create function public.soldkicks_auction_multi_live_record_ready(
 p_room uuid,p_round uuid,p_buyer uuid,p_consent uuid,p_account text,p_customer text,p_setup text,p_method text,p_shipping jsonb
) returns boolean language plpgsql security definer set search_path='' as $f$
declare a soldkicks_auction_direct.multi_seller_round_admissions_v1;
begin
 if not soldkicks_auction_direct.multi_live_enabled() or not soldkicks_auction_direct.multi_seller_verified(p_buyer)
  or soldkicks_auction_direct.order_address_ok(p_shipping) is not true then return false; end if;
 select * into a from soldkicks_auction_direct.multi_seller_round_admissions_v1
  where room_id=p_room and round_id=p_round and account_id=p_account and seller_id<>p_buyer
    and retired_at is null and expires_at>clock_timestamp() for update;
 if not found or exists(select 1 from soldkicks_auction_direct.multi_live_rounds where round_id=p_round)
    then return false; end if;
 insert into soldkicks_auction_direct.multi_live_buyer_proofs(round_id,buyer_id,consent_id,seller_account,
   customer_id,setup_id,method_id,shipping)
 values(p_round,p_buyer,p_consent,p_account,p_customer,p_setup,p_method,p_shipping)
 on conflict(round_id,buyer_id) do nothing;
 return exists(select 1 from soldkicks_auction_direct.multi_live_buyer_proofs b where b.round_id=p_round and b.buyer_id=p_buyer
  and row(b.consent_id,b.seller_account,b.customer_id,b.setup_id,b.method_id,b.shipping)
     =row(p_consent,p_account,p_customer,p_setup,p_method,p_shipping));
exception when unique_violation or check_violation or not_null_violation then return false;
end;
$f$;
create function public.soldkicks_auction_multi_live_publish(p_actor uuid,p_room uuid,p_round uuid)
returns boolean language plpgsql security definer set search_path='' as $f$
declare a soldkicks_auction_direct.multi_seller_round_admissions_v1; t timestamptz;
begin
 -- Intake cannot open until the actual signed terminal/disposition lane attests.
 if not soldkicks_auction_direct.multi_live_enabled()
   or public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
      is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
   or not soldkicks_auction_direct.multi_seller_verified(p_actor) then return false; end if;
 select * into a from soldkicks_auction_direct.multi_seller_round_admissions_v1
   where room_id=p_room and round_id=p_round and seller_id=p_actor and retired_at is null
     and expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 perform 1 from public.live_streams where id=a.room_id and seller_id=a.seller_id and status='live'
   and pinned_listing_id is null and moderation_ended_at is null for share;
 if not found then return false; end if;
 perform 1 from public.sneaker_listings where id=a.listing_id and seller_id=a.seller_id and status='queued'
   and listing_type='live_auction' and stream_id is null and not is_official and not is_dropship
   and moderated_at is null and live_moderated_at is null and not live_auto_payment for update;
 if not found then return false; end if;
 perform 1 from soldkicks_auction_direct.multi_seller_bindings where seller_id=a.seller_id and account_id=a.account_id
   and eligible and checked_at>clock_timestamp()-interval '5 minutes' for share;
 if not found or soldkicks_auction_direct.multi_seller_existing(p_actor,a.account_id)
  or not exists(select 1 from soldkicks_auction_direct.multi_live_buyer_proofs p where p.round_id=a.round_id
     and p.seller_account=a.account_id and soldkicks_auction_direct.multi_seller_verified(p.buyer_id))
  or exists(select 1 from soldkicks_auction_direct.host_rooms where room_id=a.room_id)
  or exists(select 1 from soldkicks_auction_direct.due_rounds where round_id=a.round_id or listing_id=a.listing_id)
  or exists(select 1 from soldkicks_auction_direct.winner_stock_reservations where listing_id=a.listing_id)
  or exists(select 1 from public.orders where listing_id=a.listing_id)
  or exists(select 1 from public.live_streams where pinned_listing_id=a.listing_id)
  or exists(select 1 from public.live_bid_holds where listing_id=a.listing_id and released_at is null)
   then return false; end if;
 t:=clock_timestamp();
 insert into soldkicks_auction_direct.multi_live_rounds values(p_round,p_room,a.listing_id,a.seller_id,a.account_id,
   a.opening_cents,a.increment_cents,t,t+interval '5 minutes','open');
 insert into soldkicks_auction_direct.multi_live_stock_locks values(a.listing_id,p_round);
 return true;
exception when unique_violation then return false;
end;
$f$;

-- Trusted server has freshly read the exact canceled live $10 entry Intent
-- under the same connected seller, Customer and original card.
create function public.soldkicks_auction_multi_live_record_entry(p_round uuid,p_buyer uuid,p_account text,
 p_customer text,p_method text,p_intent text,p_mode boolean,p_currency text,p_status text,
 p_authorized integer,p_captured integer)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
 if not soldkicks_auction_direct.multi_live_enabled() or not soldkicks_auction_direct.multi_seller_verified(p_buyer)
  or row(p_mode,p_currency,p_status,p_authorized,p_captured) is distinct from row(true,'usd','canceled',1000,0)
  then return false; end if;
 perform 1 from soldkicks_auction_direct.multi_live_rounds r
   join soldkicks_auction_direct.multi_live_buyer_proofs b on b.round_id=r.round_id and b.buyer_id=p_buyer
   where r.round_id=p_round and r.state='open' and r.closes_at>clock_timestamp() and r.seller_account=p_account
    and row(b.seller_account,b.customer_id,b.method_id)=(p_account,p_customer,p_method) for update of r;
 if not found then return false; end if;
 insert into soldkicks_auction_direct.multi_live_entry_proofs values(p_round,p_buyer,p_intent)
  on conflict(round_id,buyer_id) do nothing;
 return exists(select 1 from soldkicks_auction_direct.multi_live_entry_proofs where round_id=p_round and buyer_id=p_buyer and intent_id=p_intent);
exception when unique_violation or check_violation or not_null_violation then return false;
end;
$f$;
create function public.soldkicks_auction_multi_live_write_bid(p_round uuid,p_buyer uuid,p_bid uuid,p_cents integer)
returns boolean language plpgsql security definer set search_path='' as $f$
declare r soldkicks_auction_direct.multi_live_rounds; high int;
begin
 if not soldkicks_auction_direct.multi_live_enabled() or not soldkicks_auction_direct.multi_seller_verified(p_buyer)
  or p_cents is null or p_cents not between 500 and 1000000 then return false; end if;
 select * into r from soldkicks_auction_direct.multi_live_rounds where round_id=p_round for update;
 if not found or r.seller_id=p_buyer then return false; end if;
 if exists(select 1 from soldkicks_auction_direct.multi_live_bids where bid_id=p_bid) then
  return exists(select 1 from soldkicks_auction_direct.multi_live_bids where bid_id=p_bid
     and round_id=p_round and buyer_id=p_buyer and amount_cents=p_cents);
 end if;
 if r.state<>'open' or r.closes_at<=clock_timestamp()
  or not exists(select 1 from soldkicks_auction_direct.multi_live_entry_proofs where round_id=p_round and buyer_id=p_buyer)
  or not public.marketplace_listing_allows_new_trade(r.listing_id,p_buyer) then return false; end if;
 select max(amount_cents) into high from soldkicks_auction_direct.multi_live_bids where round_id=p_round;
 if p_cents<coalesce(high+r.increment_cents,r.opening_cents) then return false; end if;
 insert into soldkicks_auction_direct.multi_live_bids(bid_id,round_id,buyer_id,amount_cents) values(p_bid,p_round,p_buyer,p_cents);
 return true;
exception when unique_violation or not_null_violation then return false;
end;
$f$;
create function public.soldkicks_auction_multi_live_read_exact_room_round(p_room uuid,p_round uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('roomId',r.room_id,'roundId',r.round_id,'sellerId',r.seller_id,'sellerAccount',r.seller_account,
 'state',r.state,'openedAt',r.opened_at,'closesAt',r.closes_at,'serverNow',statement_timestamp())
 from soldkicks_auction_direct.multi_live_rounds r where r.room_id=p_room and r.round_id=p_round
$f$;
create function public.soldkicks_auction_multi_live_acquire_mapped_round(p_room uuid,p_round uuid)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare r soldkicks_auction_direct.multi_live_rounds; c soldkicks_auction_direct.multi_live_claims;
 b soldkicks_auction_direct.multi_live_bids; p soldkicks_auction_direct.multi_live_buyer_proofs;
begin
 -- A pause closes new bids, not settlement of already accepted bids.
 if not soldkicks_auction_direct.multi_live_stock_fences_ready()
  or public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
       is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
 then return jsonb_build_object('outcome','unavailable'); end if;
 select * into r from soldkicks_auction_direct.multi_live_rounds where room_id=p_room and round_id=p_round for update;
 if not found then return jsonb_build_object('outcome','unavailable'); end if;
 select * into c from soldkicks_auction_direct.multi_live_claims where round_id=p_round;
 if found then return jsonb_build_object('outcome','existing_claim','roundId',p_round,'claimKey',c.claim_key); end if;
 if r.state<>'open' then return jsonb_build_object('outcome','unavailable'); end if;
 if r.closes_at>clock_timestamp() then return jsonb_build_object('outcome','not_due'); end if;
 if not exists(select 1 from soldkicks_auction_direct.multi_live_stock_locks where listing_id=r.listing_id and round_id=p_round)
 then return jsonb_build_object('outcome','unavailable'); end if;
 select * into b from soldkicks_auction_direct.multi_live_bids
  where round_id=p_round order by amount_cents desc,accepted_at,bid_id limit 1;
 if not found then
   update soldkicks_auction_direct.multi_live_rounds set state='no_bid' where round_id=p_round;
   return jsonb_build_object('outcome','no_bid'); -- keep stock fenced until reviewed terminal release
 end if;
 select * into p from soldkicks_auction_direct.multi_live_buyer_proofs where round_id=p_round and buyer_id=b.buyer_id;
 if not found or p.seller_account<>r.seller_account or not soldkicks_auction_direct.multi_seller_verified(p.buyer_id)
  or public.marketplace_listing_allows_new_trade(r.listing_id,p.buyer_id) is not true
  then return jsonb_build_object('outcome','unavailable'); end if;
 insert into soldkicks_auction_direct.multi_live_claims(round_id,bid_id,buyer_id,consent_id,amount_cents)
 values(p_round,b.bid_id,b.buyer_id,p.consent_id,b.amount_cents) returning * into c;
 update soldkicks_auction_direct.multi_live_rounds set state='claimed' where round_id=p_round;
 return jsonb_build_object('outcome','claimed','roundId',p_round,'claimKey',c.claim_key);
end;
$f$;
create function public.soldkicks_auction_multi_live_read_exact_claim(p_round uuid,p_claim uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('roundId',c.round_id,'roomId',r.room_id,'claimKey',c.claim_key,'bidId',c.bid_id,
 'consentId',c.consent_id,'buyerId',c.buyer_id,'sellerId',r.seller_id,'sellerAccount',r.seller_account,
 'customerId',p.customer_id,'paymentMethodId',p.method_id,'amountCents',c.amount_cents,'feeCents',c.fee_cents,
 'intentId',c.intent_id,'state',case when c.intent_id is null then 'reserved' else 'charging' end)
 from soldkicks_auction_direct.multi_live_claims c
 join soldkicks_auction_direct.multi_live_rounds r on r.round_id=c.round_id and r.state='claimed'
 join soldkicks_auction_direct.multi_live_buyer_proofs p on p.round_id=r.round_id and p.buyer_id=c.buyer_id and p.consent_id=c.consent_id
 where c.round_id=p_round and c.claim_key=p_claim
$f$;
create function public.soldkicks_auction_multi_live_list_due_rounds(p_limit integer)
returns table("roomId" uuid,"roundId" uuid) language sql stable security definer set search_path='' as $f$
 select r.room_id,r.round_id from soldkicks_auction_direct.multi_live_rounds r
 where p_limit between 1 and 3 and r.state in ('open','claimed') and r.closes_at<=statement_timestamp()
 order by r.closes_at,r.round_id limit case when p_limit between 1 and 3 then p_limit else 0 end
$f$;
-- All provider attempts remain closed until a reviewed signed terminal writer
-- is present even if private test fixtures prepare a complete winner.
create function public.soldkicks_auction_multi_live_reserve_provider_lane(p_round uuid,p_claim uuid,p_lane text,p_key text,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare c soldkicks_auction_direct.multi_live_claims; a soldkicks_auction_direct.multi_live_attempts;
begin
 if public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
      is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
  or p_lane is null or p_lane not in ('create','confirm') or p_key is null
  or p_key!~('^soldkicks-auction-v1-'||p_lane||'-[0-9a-f]{64}$') then return false; end if;
 select * into c from soldkicks_auction_direct.multi_live_claims where round_id=p_round and claim_key=p_claim for update;
 if not found or c.intent_id is distinct from p_intent or (p_lane='create') is distinct from (p_intent is null)
  then return false; end if;
 insert into soldkicks_auction_direct.multi_live_attempts values(p_round,p_lane,p_key,p_intent,clock_timestamp()+interval '10 hours')
 on conflict(round_id,lane) do nothing;
 select * into a from soldkicks_auction_direct.multi_live_attempts where round_id=p_round and lane=p_lane;
 return a.request_key=p_key and a.intent_id is not distinct from p_intent and a.expires_at>clock_timestamp();
exception when unique_violation then return false;
end;
$f$;
create function public.soldkicks_auction_multi_live_bind_provider_intent(p_round uuid,p_claim uuid,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare c soldkicks_auction_direct.multi_live_claims;
begin
 if public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
      is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
  or p_intent is null or p_intent!~'^pi_[A-Za-z0-9]{4,120}$' then return false; end if;
 select * into c from soldkicks_auction_direct.multi_live_claims where round_id=p_round and claim_key=p_claim for update;
 if not found then return false; end if;
 if c.intent_id is not null then return c.intent_id=p_intent; end if;
 if not exists(select 1 from soldkicks_auction_direct.multi_live_attempts where round_id=p_round and lane='create'
  and expires_at>clock_timestamp() and intent_id is null) then return false; end if;
 update soldkicks_auction_direct.multi_live_claims set intent_id=p_intent where round_id=p_round;
 return true;
exception when unique_violation then return false;
end;
$f$;
do $ports$
declare f record;
begin
 for f in select oid::regprocedure as signature from pg_proc where pronamespace='public'::regnamespace
   and proname in ('soldkicks_auction_multi_live_assert_scope','soldkicks_auction_multi_live_record_ready',
    'soldkicks_auction_multi_live_publish','soldkicks_auction_multi_live_record_entry','soldkicks_auction_multi_live_write_bid',
    'soldkicks_auction_multi_live_read_exact_room_round','soldkicks_auction_multi_live_acquire_mapped_round',
    'soldkicks_auction_multi_live_read_exact_claim','soldkicks_auction_multi_live_list_due_rounds',
    'soldkicks_auction_multi_live_reserve_provider_lane','soldkicks_auction_multi_live_bind_provider_intent') loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.signature);
  execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end;
$ports$;
commit;
