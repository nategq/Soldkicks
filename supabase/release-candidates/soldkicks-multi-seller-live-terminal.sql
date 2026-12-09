-- Dormant terminal candidate. Does not change hard-null runtime attestation,
-- seller selection, pilot writes, webhook subscriptions, or production flags.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
create table soldkicks_auction_direct.multi_live_terminal(
 round_id uuid primary key references soldkicks_auction_direct.multi_live_claims(round_id),
 claim_key uuid not null unique,
 intent_id text not null unique,
 initial_event text not null unique check(initial_event~'^evt_[A-Za-z0-9]{4,120}$'),
 action text not null check(action in ('paid_order','zero_capture_relist')),
 received_at timestamptz not null default clock_timestamp()
);
create table soldkicks_auction_direct.multi_live_terminal_events(
 event_id text primary key check(event_id~'^evt_[A-Za-z0-9]{4,120}$'),
 round_id uuid not null references soldkicks_auction_direct.multi_live_terminal(round_id)
);
create table soldkicks_auction_direct.multi_live_disposition(
 round_id uuid primary key references soldkicks_auction_direct.multi_live_terminal(round_id),
 outcome text not null check(outcome in ('paid','quarantined','zero_capture_fenced')),
 order_id uuid unique references public.orders(id),
 committed_at timestamptz not null default clock_timestamp(),
 check((outcome='paid')=(order_id is not null))
);
-- Ephemeral permit is visible inside the signed terminal transaction only.
-- An arbitrary SQL/API order writer cannot see or create this permit.
create table soldkicks_auction_direct.multi_live_apply_permit(
 round_id uuid primary key references soldkicks_auction_direct.multi_live_terminal(round_id),
 order_id uuid not null unique
);
alter table soldkicks_auction_direct.multi_live_terminal enable row level security;
alter table soldkicks_auction_direct.multi_live_terminal_events enable row level security;
alter table soldkicks_auction_direct.multi_live_disposition enable row level security;
alter table soldkicks_auction_direct.multi_live_apply_permit enable row level security;
revoke all on soldkicks_auction_direct.multi_live_terminal,soldkicks_auction_direct.multi_live_terminal_events,
 soldkicks_auction_direct.multi_live_disposition,soldkicks_auction_direct.multi_live_apply_permit from public,anon,authenticated,service_role;
create trigger multi_live_terminal_retain before update or delete on soldkicks_auction_direct.multi_live_terminal
 for each row execute function soldkicks_auction_direct.multi_live_retain();
create trigger multi_live_terminal_events_retain before update or delete on soldkicks_auction_direct.multi_live_terminal_events
 for each row execute function soldkicks_auction_direct.multi_live_retain();
create trigger multi_live_disposition_retain before update or delete on soldkicks_auction_direct.multi_live_disposition
 for each row execute function soldkicks_auction_direct.multi_live_retain();

-- Exact immutable public order terms. Provider signature and current Stripe
-- readback are checked by the dedicated transport before this service RPC.
create function soldkicks_auction_direct.multi_live_order_matches(p_round uuid,o public.orders)
returns boolean language sql stable security definer set search_path='' as $f$
 select exists(select 1 from soldkicks_auction_direct.multi_live_rounds r
   join soldkicks_auction_direct.multi_live_claims c on c.round_id=r.round_id and c.intent_id is not null
   join soldkicks_auction_direct.multi_live_terminal h on h.round_id=r.round_id and h.claim_key=c.claim_key
     and h.intent_id=c.intent_id and h.action='paid_order'
   join soldkicks_auction_direct.multi_live_buyer_proofs b on b.round_id=r.round_id and b.buyer_id=c.buyer_id
     and b.consent_id=c.consent_id and b.seller_account=r.seller_account
   where r.round_id=p_round and row(o.listing_id,o.buyer_id,o.seller_id,o.stripe_account_id,o.amount_cents,o.fee_cents,
       o.stripe_payment_intent_id,o.shipping,o.checkout_buyer_name)
      =row(r.listing_id,c.buyer_id,r.seller_id,r.seller_account,c.amount_cents,c.fee_cents,c.intent_id,b.shipping,b.shipping->>'name')
     and o.payment_livemode is true and o.is_official is false and o.is_dropship is false and o.stripe_session_id is null)
$f$;
revoke all on function soldkicks_auction_direct.multi_live_order_matches(uuid,public.orders) from public,anon,authenticated,service_role;

create or replace function soldkicks_auction_direct.multi_live_block_stock_write()
returns trigger language plpgsql security definer set search_path='' as $f$
declare item uuid; round_ref uuid;
begin
 if tg_table_name='sneaker_listings' then item:=old.id;
 elsif tg_table_name='live_streams' then item:=new.pinned_listing_id;
 else item:=new.listing_id; end if;
 if item is null and tg_op='UPDATE' and tg_table_name='orders' then item:=old.listing_id; end if;
 if item is null then return new; end if;
 if tg_table_name<>'sneaker_listings' then
  perform 1 from public.sneaker_listings where id=item and listing_type='live_auction' and not is_official and not is_dropship for update;
 end if;
 select s.round_id into round_ref from soldkicks_auction_direct.multi_live_stock_locks s where s.listing_id=item;
 if found then
  if tg_table_name='orders' and tg_op='INSERT' then
   if new.status='awaiting_shipment' and exists(select 1 from soldkicks_auction_direct.multi_live_apply_permit p
      where p.round_id=round_ref and p.order_id=new.id)
      and soldkicks_auction_direct.multi_live_order_matches(round_ref,new) then return new; end if;
  elsif tg_table_name='orders' and tg_op='UPDATE' then
   if exists(select 1 from soldkicks_auction_direct.multi_live_disposition d where d.round_id=round_ref and d.order_id=old.id and d.outcome='paid')
      and new.id=old.id and soldkicks_auction_direct.multi_live_order_matches(round_ref,new)
      and ((old.status='awaiting_shipment' and new.status in ('awaiting_shipment','shipped'))
        or (old.status='shipped' and new.status in ('shipped','delivered'))
        or (old.status='delivered' and new.status='delivered')) then return new; end if;
  elsif tg_table_name='sneaker_listings' and tg_op='UPDATE' then
   if old.status='queued' and new.status='sold'
      and (to_jsonb(new)-'status') is not distinct from (to_jsonb(old)-'status')
      and exists(select 1 from soldkicks_auction_direct.multi_live_apply_permit p join public.orders o on o.id=p.order_id
        where p.round_id=round_ref and soldkicks_auction_direct.multi_live_order_matches(round_ref,o)) then return new; end if;
  end if;
  raise exception 'Inventory is reserved in the independent auction ledger';
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end;
$f$;

-- Ensure shipping-only changes, order removal, or rebinding from a reserved
-- item cannot circumvent the existing stock-fence trigger on column updates.
create function soldkicks_auction_direct.multi_live_order_integrity()
returns trigger language plpgsql security definer set search_path='' as $f$
declare round_ref uuid;
begin
 select d.round_id into round_ref from soldkicks_auction_direct.multi_live_disposition d where d.order_id=old.id and d.outcome='paid';
 if not found then if tg_op='DELETE' then return old; end if;return new; end if;
 if tg_op='DELETE' then raise exception 'Retain the signed auction order'; end if;
 if old.id is distinct from new.id or soldkicks_auction_direct.multi_live_order_matches(round_ref,new) is not true
    then raise exception 'Signed auction order terms are immutable'; end if;
 return new;
end;
$f$;
revoke all on function soldkicks_auction_direct.multi_live_order_integrity()
 from public,anon,authenticated,service_role;
create trigger multi_live_order_integrity before update or delete on public.orders
 for each row execute function soldkicks_auction_direct.multi_live_order_integrity();

create function public.soldkicks_auction_multi_live_consume_verified_terminal(
 p_round uuid,p_claim uuid,p_event text,p_intent text,p_action text
) returns text language plpgsql security definer set search_path='' as $f$
declare r soldkicks_auction_direct.multi_live_rounds; c soldkicks_auction_direct.multi_live_claims;
 b soldkicks_auction_direct.multi_live_buyer_proofs; h soldkicks_auction_direct.multi_live_terminal;
 d soldkicks_auction_direct.multi_live_disposition; lot public.sneaker_listings; new_id uuid; event_round uuid; moderated_room boolean;
begin
 if public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
     is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
  or p_event is null or p_event!~'^evt_[A-Za-z0-9]{4,120}$' or p_intent is null
  or p_action is null or p_action not in ('paid_order','zero_capture_relist') then return 'review'; end if;
 select * into r from soldkicks_auction_direct.multi_live_rounds where round_id=p_round and state='claimed' for update;
 if not found then return 'review'; end if;
 -- An exact replay is classified from durable signed evidence, not mutable
 -- listing/room state or the stock reservation that may already be released.
 select * into c from soldkicks_auction_direct.multi_live_claims where round_id=p_round and claim_key=p_claim and intent_id=p_intent for update;
 if not found then return 'review'; end if;
 select round_id into event_round from soldkicks_auction_direct.multi_live_terminal_events where event_id=p_event;
 if found and event_round<>p_round then return 'review'; end if;
 select * into h from soldkicks_auction_direct.multi_live_terminal where round_id=p_round;
 if found then
  if row(h.claim_key,h.intent_id,h.action) is distinct from row(p_claim,p_intent,p_action) then return 'review'; end if;
  select * into d from soldkicks_auction_direct.multi_live_disposition where round_id=p_round;
  if not found then return 'review'; end if;
  insert into soldkicks_auction_direct.multi_live_terminal_events values(p_event,p_round) on conflict do nothing;
  select round_id into event_round from soldkicks_auction_direct.multi_live_terminal_events where event_id=p_event;
  return case when event_round is distinct from p_round then 'review' when d.outcome='quarantined' then 'quarantined' else 'duplicate' end;
 end if;
 select moderation_ended_at is not null into moderated_room from public.live_streams
  where id=r.room_id and seller_id=r.seller_id for share;
 if not found then return 'review'; end if;
 select * into lot from public.sneaker_listings where id=r.listing_id and seller_id=r.seller_id
  and listing_type='live_auction' and is_official is false and is_dropship is false for update;
 if not found then return 'review'; end if;
 if not exists(select 1 from soldkicks_auction_direct.multi_live_stock_locks where listing_id=r.listing_id and round_id=p_round)
  then return 'review'; end if;
 select * into b from soldkicks_auction_direct.multi_live_buyer_proofs
   where round_id=p_round and buyer_id=c.buyer_id and consent_id=c.consent_id and seller_account=r.seller_account;
 if not found or soldkicks_auction_direct.order_address_ok(b.shipping) is not true then return 'review'; end if;
 if lot.status<>'queued' or exists(select 1 from public.orders where listing_id=r.listing_id) then return 'review'; end if;
 insert into soldkicks_auction_direct.multi_live_terminal(round_id,claim_key,intent_id,initial_event,action)
  values(p_round,p_claim,p_intent,p_event,p_action);
 insert into soldkicks_auction_direct.multi_live_terminal_events values(p_event,p_round);
 if p_action='zero_capture_relist' then
   -- Durable zero-capture truth is not permission to make stock available.
   insert into soldkicks_auction_direct.multi_live_disposition(round_id,outcome) values(p_round,'zero_capture_fenced');
   return 'applied';
 end if;
 if moderated_room or public.marketplace_listing_allows_new_trade(r.listing_id,c.buyer_id) is not true
  or public.marketplace_user_trade_restricted(c.buyer_id) is not false
  or public.marketplace_user_trade_restricted(r.seller_id) is not false then
   insert into soldkicks_auction_direct.multi_live_disposition(round_id,outcome) values(p_round,'quarantined');
   return 'quarantined';
 end if;
 begin
   new_id:=gen_random_uuid();
   insert into soldkicks_auction_direct.multi_live_apply_permit values(p_round,new_id);
   insert into public.orders(id,listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at,
     status,shipping,checkout_buyer_name,payment_livemode,is_official,is_dropship,stripe_payment_intent_id,
     sneaker_title,sneaker_size,sneaker_size_system,sneaker_photo)
   values(new_id,r.listing_id,c.buyer_id,r.seller_id,c.amount_cents,c.fee_cents,r.seller_account,clock_timestamp(),
     'awaiting_shipment',b.shipping,b.shipping->>'name',true,false,false,p_intent,
     concat_ws(' ',lot.brand,lot.model_name),lot.us_size,lot.size_system,lot.photo_urls[1]);
   update public.sneaker_listings set status='sold' where id=r.listing_id and status='queued';
   if not found then raise exception 'Missing independent lot'; end if;
   delete from soldkicks_auction_direct.multi_live_apply_permit where round_id=p_round;
   insert into soldkicks_auction_direct.multi_live_disposition(round_id,outcome,order_id) values(p_round,'paid',new_id);
   -- Retain the stock lock as a permanent sold disposition. This lane never
   -- changes a public room pin or ends a stream; only its exact lot is sold.
   return 'applied';
 exception when raise_exception then
   if sqlerrm is distinct from 'This listing is unavailable'
     or public.marketplace_listing_allows_new_trade(r.listing_id,c.buyer_id) is not false then raise; end if;
   insert into soldkicks_auction_direct.multi_live_disposition(round_id,outcome) values(p_round,'quarantined');
   return 'quarantined';
 end;
exception when unique_violation then return 'review';
end;
$f$;

create function public.soldkicks_auction_multi_live_release_paid_room(p_round uuid)
returns text language sql stable security definer set search_path='' as $f$
 select case when exists(select 1 from soldkicks_auction_direct.multi_live_disposition d
  join soldkicks_auction_direct.multi_live_rounds r on r.round_id=d.round_id
  join public.orders o on o.id=d.order_id
  join public.sneaker_listings l on l.id=r.listing_id and l.status='sold'
  where d.round_id=p_round and d.outcome='paid' and soldkicks_auction_direct.multi_live_order_matches(p_round,o))
  then 'duplicate' else 'review' end
$f$;

-- Keep scheduler discovery out of terminal (including quarantined) work.
create or replace function public.soldkicks_auction_multi_live_list_due_rounds(p_limit integer)
returns table("roomId" uuid,"roundId" uuid) language sql stable security definer set search_path='' as $f$
 select r.room_id,r.round_id from soldkicks_auction_direct.multi_live_rounds r
 where p_limit between 1 and 3 and r.state in ('open','claimed') and r.closes_at<=statement_timestamp()
  and not exists(select 1 from soldkicks_auction_direct.multi_live_terminal h where h.round_id=r.round_id)
 -- Previously claimed rounds can be waiting for the winner's bank. Never
 -- let those retries consume every tick while unopened claims go overdue.
 order by (r.state='open') desc,r.closes_at,r.round_id
 limit case when p_limit between 1 and 3 then p_limit else 0 end
$f$;
create or replace function public.soldkicks_auction_multi_live_reserve_provider_lane(p_round uuid,p_claim uuid,p_lane text,p_key text,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare c soldkicks_auction_direct.multi_live_claims; a soldkicks_auction_direct.multi_live_attempts;
begin
 if public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
      is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
  or p_lane is null or p_lane not in ('create','confirm') or p_key is null
  or p_key!~('^soldkicks-auction-v1-'||p_lane||'-[0-9a-f]{64}$') then return false; end if;
 select * into c from soldkicks_auction_direct.multi_live_claims where round_id=p_round and claim_key=p_claim for update;
 if not found or exists(select 1 from soldkicks_auction_direct.multi_live_terminal where round_id=p_round)
  or c.intent_id is distinct from p_intent or (p_lane='create') is distinct from (p_intent is null)
  then return false; end if;
 insert into soldkicks_auction_direct.multi_live_attempts values(p_round,p_lane,p_key,p_intent,clock_timestamp()+interval '10 hours')
 on conflict(round_id,lane) do nothing;
 select * into a from soldkicks_auction_direct.multi_live_attempts where round_id=p_round and lane=p_lane;
 return a.request_key=p_key and a.intent_id is not distinct from p_intent and a.expires_at>clock_timestamp();
exception when unique_violation then return false;
end;
$f$;
create or replace function public.soldkicks_auction_multi_live_bind_provider_intent(p_round uuid,p_claim uuid,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare c soldkicks_auction_direct.multi_live_claims;
begin
 if public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
      is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
  or p_intent is null or p_intent!~'^pi_[A-Za-z0-9]{4,120}$' then return false; end if;
 select * into c from soldkicks_auction_direct.multi_live_claims where round_id=p_round and claim_key=p_claim for update;
 if not found or exists(select 1 from soldkicks_auction_direct.multi_live_terminal where round_id=p_round)
  then return false; end if;
 if c.intent_id is not null then return c.intent_id=p_intent; end if;
 if not exists(select 1 from soldkicks_auction_direct.multi_live_attempts where round_id=p_round and lane='create'
  and expires_at>clock_timestamp() and intent_id is null) then return false; end if;
 update soldkicks_auction_direct.multi_live_claims set intent_id=p_intent where round_id=p_round;
 return true;
exception when unique_violation then return false;
end;
$f$;
revoke all on function public.soldkicks_auction_multi_live_consume_verified_terminal(uuid,uuid,text,text,text),
 public.soldkicks_auction_multi_live_release_paid_room(uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_live_consume_verified_terminal(uuid,uuid,text,text,text),
 public.soldkicks_auction_multi_live_release_paid_room(uuid) to service_role;
commit;
