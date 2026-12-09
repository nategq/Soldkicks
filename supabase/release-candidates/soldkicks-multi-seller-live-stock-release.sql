-- Candidate only; install after terminal, browser hold reservations and attestation.
-- The exact unpaid inventory reservation can be retired, but no financial proof,
-- accepted bid, order, payment claim, or signed terminal event is deleted.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
do $verify$
begin
 if to_regprocedure('soldkicks_auction_direct.multi_live_entry_holds_unsettled(uuid)') is null then
  raise exception 'Independent entry-hold reconciliation is required';
 end if;
end
$verify$;
create table soldkicks_auction_direct.multi_live_stock_releases(
 round_id uuid primary key references soldkicks_auction_direct.multi_live_rounds(round_id),
 listing_id uuid not null references public.sneaker_listings(id),
 reason text not null check(reason in ('no_bid','verified_zero_capture')),
 terminal_event text references soldkicks_auction_direct.multi_live_terminal_events(event_id),
 released_at timestamptz not null default clock_timestamp(),
 check((reason='verified_zero_capture')=(terminal_event is not null))
);
alter table soldkicks_auction_direct.multi_live_stock_releases enable row level security;
revoke all on soldkicks_auction_direct.multi_live_stock_releases from public,anon,authenticated,service_role;
create trigger multi_live_stock_releases_retain before update or delete on soldkicks_auction_direct.multi_live_stock_releases
 for each row execute function soldkicks_auction_direct.multi_live_retain();

create function soldkicks_auction_direct.multi_live_stock_release_fence()
returns trigger language plpgsql set search_path='' as $f$
begin
 if tg_op='DELETE' and exists(select 1 from soldkicks_auction_direct.multi_live_stock_releases rel
    where rel.round_id=old.round_id and rel.listing_id=old.listing_id) then return old; end if;
 raise exception 'Retain the immutable multi-seller evidence';
end
$f$;
revoke all on function soldkicks_auction_direct.multi_live_stock_release_fence() from public,anon,authenticated,service_role;
create or replace trigger multi_live_stock_retain before update or delete on soldkicks_auction_direct.multi_live_stock_locks
 for each row execute function soldkicks_auction_direct.multi_live_stock_release_fence();

-- A paid room may prepare another lot after exact order settlement. Its
-- original sold lot remains locked permanently; this only permits admission retirement.
create function soldkicks_auction_direct.multi_live_paid_admission_can_retire(p_round uuid,p_listing uuid)
returns boolean language sql stable set search_path='' as $f$
 select exists(select 1 from soldkicks_auction_direct.multi_live_disposition d
  join soldkicks_auction_direct.multi_live_rounds r on r.round_id=d.round_id and r.state='claimed'
  join soldkicks_auction_direct.multi_live_terminal h on h.round_id=r.round_id and h.action='paid_order'
  join soldkicks_auction_direct.multi_live_terminal_events e on e.round_id=h.round_id and e.event_id=h.initial_event
  join public.orders o on o.id=d.order_id
  join public.sneaker_listings l on l.id=r.listing_id and l.status='sold'
  join soldkicks_auction_direct.multi_live_stock_locks lock on lock.listing_id=r.listing_id and lock.round_id=r.round_id
  where d.round_id=p_round and r.listing_id=p_listing and d.outcome='paid'
   and soldkicks_auction_direct.multi_live_order_matches(p_round,o))
$f$;
revoke all on function soldkicks_auction_direct.multi_live_paid_admission_can_retire(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function soldkicks_auction_direct.multi_live_no_late_retire()
returns trigger language plpgsql set search_path='' as $f$
begin
 if exists(select 1 from soldkicks_auction_direct.multi_live_rounds where round_id=old.round_id)
  and not exists(select 1 from soldkicks_auction_direct.multi_live_stock_releases rel
    where rel.round_id=old.round_id and rel.listing_id=old.listing_id)
  and not soldkicks_auction_direct.multi_live_paid_admission_can_retire(old.round_id,old.listing_id)
 then raise exception 'An admitted auction needs a verified terminal disposition'; end if;
 return new;
end
$f$;

create or replace function public.soldkicks_auction_multi_live_release_paid_room(p_round uuid)
returns text language plpgsql security definer set search_path='' as $f$
declare r soldkicks_auction_direct.multi_live_rounds; a soldkicks_auction_direct.multi_seller_round_admissions_v1;
begin
 if public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
   is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
 then return 'review'; end if;
 select * into r from soldkicks_auction_direct.multi_live_rounds where round_id=p_round and state='claimed' for update;
 if not found or not soldkicks_auction_direct.multi_live_paid_admission_can_retire(r.round_id,r.listing_id) then return 'review'; end if;
 select * into a from soldkicks_auction_direct.multi_seller_round_admissions_v1
  where round_id=r.round_id and room_id=r.room_id and listing_id=r.listing_id and seller_id=r.seller_id
    and account_id=r.seller_account for update;
 if not found then return 'review'; end if;
 if a.retired_at is not null then return 'duplicate'; end if;
 update soldkicks_auction_direct.multi_seller_round_admissions_v1 set retired_at=clock_timestamp()
  where round_id=r.round_id and retired_at is null;
 if found then return 'applied'; end if;
 return 'review';
end
$f$;
revoke all on function public.soldkicks_auction_multi_live_release_paid_room(uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_live_release_paid_room(uuid) to service_role;

create function public.soldkicks_auction_multi_live_release_unpaid_stock(p_room uuid,p_round uuid)
returns text language plpgsql security definer set search_path='' as $f$
declare
 r soldkicks_auction_direct.multi_live_rounds;
 a soldkicks_auction_direct.multi_seller_round_admissions_v1;
 release_reason text;
 signed_event text;
begin
 if public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
   is distinct from jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
 then return 'review'; end if;
 -- Serialize with due-round acquisition, entry reservations and terminal writes.
 select * into r from soldkicks_auction_direct.multi_live_rounds
  where room_id=p_room and round_id=p_round for update;
 if not found or r.closes_at>clock_timestamp() then return 'review'; end if;
 -- Wait for any in-flight bind/finalize to expose its final state. Reserve
 -- itself locks the now-terminal round, so no new attempts can appear.
 perform 1 from soldkicks_auction_direct.multi_live_entry_hold_attempts
  where round_id=r.round_id order by buyer_id for update;
 if exists(select 1 from soldkicks_auction_direct.multi_live_stock_releases
   where round_id=r.round_id and listing_id=r.listing_id) then return 'duplicate'; end if;
 select * into a from soldkicks_auction_direct.multi_seller_round_admissions_v1
  where round_id=r.round_id and room_id=r.room_id and listing_id=r.listing_id and seller_id=r.seller_id
   and account_id=r.seller_account and retired_at is null for update;
 if not found then return 'review'; end if;
 perform 1 from public.live_streams where id=r.room_id and seller_id=r.seller_id
   and pinned_listing_id is null and moderation_ended_at is null for share;
 if not found then return 'review'; end if;
 perform 1 from public.sneaker_listings l where l.id=r.listing_id and l.seller_id=r.seller_id
   and l.listing_type='live_auction' and l.status='queued' and l.stream_id is null
   and not l.is_official and not l.is_dropship and not l.live_auto_payment
   and l.moderated_at is null and l.live_moderated_at is null for update;
 if not found or not soldkicks_auction_direct.multi_seller_verified(r.seller_id)
  or public.marketplace_listing_allows_new_trade(r.listing_id,null) is not true
  or exists(select 1 from public.orders where listing_id=r.listing_id)
  or exists(select 1 from public.live_streams where pinned_listing_id=r.listing_id)
  or exists(select 1 from public.live_bid_holds where listing_id=r.listing_id and released_at is null)
  or exists(select 1 from soldkicks_auction_direct.due_rounds where listing_id=r.listing_id or round_id=r.round_id)
  or exists(select 1 from soldkicks_auction_direct.winner_stock_reservations where listing_id=r.listing_id)
  or not exists(select 1 from soldkicks_auction_direct.multi_live_stock_locks
    where listing_id=r.listing_id and round_id=r.round_id)
  or soldkicks_auction_direct.multi_live_entry_holds_unsettled(r.round_id) is distinct from false
 then return 'review'; end if;

 if r.state='no_bid' then
  if exists(select 1 from soldkicks_auction_direct.multi_live_bids where round_id=r.round_id)
   or exists(select 1 from soldkicks_auction_direct.multi_live_claims where round_id=r.round_id)
   or exists(select 1 from soldkicks_auction_direct.multi_live_terminal where round_id=r.round_id)
   or exists(select 1 from soldkicks_auction_direct.multi_live_disposition where round_id=r.round_id)
  then return 'review'; end if;
  release_reason:='no_bid';
 elsif r.state='claimed' then
  select h.initial_event into signed_event
  from soldkicks_auction_direct.multi_live_terminal h
  join soldkicks_auction_direct.multi_live_terminal_events e on e.event_id=h.initial_event and e.round_id=h.round_id
  join soldkicks_auction_direct.multi_live_claims c on c.round_id=h.round_id and c.claim_key=h.claim_key and c.intent_id=h.intent_id
  join soldkicks_auction_direct.multi_live_disposition d on d.round_id=h.round_id and d.outcome='zero_capture_fenced' and d.order_id is null
  where h.round_id=r.round_id and h.action='zero_capture_relist';
  if not found then return 'review'; end if;
  release_reason:='verified_zero_capture';
 else return 'review';
 end if;
 insert into soldkicks_auction_direct.multi_live_stock_releases(round_id,listing_id,reason,terminal_event)
  values(r.round_id,r.listing_id,release_reason,signed_event);
 update soldkicks_auction_direct.multi_seller_round_admissions_v1 set retired_at=clock_timestamp()
  where round_id=r.round_id and listing_id=r.listing_id and retired_at is null;
 if not found then raise exception 'Independent stock release admission mismatch'; end if;
 delete from soldkicks_auction_direct.multi_live_stock_locks
  where round_id=r.round_id and listing_id=r.listing_id;
 if not found then raise exception 'Independent stock release lock mismatch'; end if;
 return 'released';
exception when unique_violation then return 'review';
end
$f$;
revoke all on function public.soldkicks_auction_multi_live_release_unpaid_stock(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_live_release_unpaid_stock(uuid,uuid) to service_role;
-- Discovery is advisory and bounded. Every candidate is rechecked under
-- locks by the exact release writer, and blocked lots do not starve clean ones.
create function public.soldkicks_auction_multi_live_list_unpaid_stock_releases(p_limit integer)
returns jsonb language sql stable security definer set search_path='' as $f$
 select coalesce(jsonb_agg(jsonb_build_object('roomId',ready.room_id,'roundId',ready.round_id)), '[]'::jsonb)
 from (
  select r.room_id,r.round_id from soldkicks_auction_direct.multi_live_rounds r
  join soldkicks_auction_direct.multi_live_stock_locks l on l.listing_id=r.listing_id and l.round_id=r.round_id
  join soldkicks_auction_direct.multi_seller_round_admissions_v1 a on a.round_id=r.round_id
    and a.room_id=r.room_id and a.listing_id=r.listing_id and a.seller_id=r.seller_id and a.account_id=r.seller_account
    and a.retired_at is null
  join public.live_streams room on room.id=r.room_id and room.seller_id=r.seller_id
    and room.pinned_listing_id is null and room.moderation_ended_at is null
  join public.sneaker_listings item on item.id=r.listing_id and item.seller_id=r.seller_id
    and item.listing_type='live_auction' and item.status='queued' and item.stream_id is null
    and not item.is_official and not item.is_dropship and not item.live_auto_payment
    and item.moderated_at is null and item.live_moderated_at is null
  where r.closes_at<=statement_timestamp()
   and soldkicks_auction_direct.multi_seller_verified(r.seller_id)
   and public.marketplace_listing_allows_new_trade(r.listing_id,null)
   and not soldkicks_auction_direct.multi_live_entry_holds_unsettled(r.round_id)
   and not exists(select 1 from public.orders where listing_id=r.listing_id)
   and not exists(select 1 from public.live_streams where pinned_listing_id=r.listing_id)
   and not exists(select 1 from public.live_bid_holds where listing_id=r.listing_id and released_at is null)
   and not exists(select 1 from soldkicks_auction_direct.due_rounds where listing_id=r.listing_id or round_id=r.round_id)
   and not exists(select 1 from soldkicks_auction_direct.winner_stock_reservations where listing_id=r.listing_id)
   and not exists(select 1 from soldkicks_auction_direct.multi_live_stock_releases where round_id=r.round_id)
   and ((r.state='no_bid'
     and not exists(select 1 from soldkicks_auction_direct.multi_live_bids where round_id=r.round_id)
     and not exists(select 1 from soldkicks_auction_direct.multi_live_claims where round_id=r.round_id)
     and not exists(select 1 from soldkicks_auction_direct.multi_live_terminal where round_id=r.round_id)
     and not exists(select 1 from soldkicks_auction_direct.multi_live_disposition where round_id=r.round_id))
    or (r.state='claimed' and exists(select 1
     from soldkicks_auction_direct.multi_live_disposition d
     join soldkicks_auction_direct.multi_live_terminal h on h.round_id=d.round_id and h.action='zero_capture_relist'
     join soldkicks_auction_direct.multi_live_terminal_events e on e.round_id=h.round_id and e.event_id=h.initial_event
     join soldkicks_auction_direct.multi_live_claims c on c.round_id=h.round_id and c.claim_key=h.claim_key and c.intent_id=h.intent_id
     where d.round_id=r.round_id and d.outcome='zero_capture_fenced' and d.order_id is null)))
   and public.soldkicks_auction_multi_live_assert_scope('acct_1UhWcfL3kS8Xmdg8','settlement')
    = jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose','settlement')
  order by r.closes_at,r.round_id
  limit case when p_limit between 1 and 3 then p_limit else 0 end
 ) ready
$f$;
revoke all on function public.soldkicks_auction_multi_live_list_unpaid_stock_releases(integer) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_multi_live_list_unpaid_stock_releases(integer) to service_role;
create function soldkicks_auction_direct.multi_live_unpaid_stock_release_due()
returns boolean language sql stable set search_path='' as $f$
 select jsonb_array_length(public.soldkicks_auction_multi_live_list_unpaid_stock_releases(1))=1
$f$;
revoke all on function soldkicks_auction_direct.multi_live_unpaid_stock_release_due() from public,anon,authenticated,service_role;
commit;
