-- Staged preparation only, after the independent multi-seller frozen map.
-- No bidder permission, capture, live countdown, canonical or legacy changes.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
create table soldkicks_auction_direct.multi_seller_admission_control_v1(
 singleton boolean primary key check(singleton),
 preparation_open boolean not null default false
);
insert into soldkicks_auction_direct.multi_seller_admission_control_v1(singleton) values(true);
create table soldkicks_auction_direct.multi_seller_round_admissions_v1(
 round_id uuid primary key references soldkicks_auction_direct.multi_seller_round_map(round_id),
 room_id uuid not null,
 listing_id uuid not null,
 seller_id uuid not null,
 account_id text not null,
 opening_cents integer not null check(opening_cents between 500 and 1000000),
 increment_cents integer not null check(increment_cents=100),
 prepared_at timestamptz not null,
 expires_at timestamptz not null check(expires_at=prepared_at+interval '20 minutes'),
 retired_at timestamptz check(retired_at>=prepared_at)
);
create unique index multi_seller_admission_v1_active_room
 on soldkicks_auction_direct.multi_seller_round_admissions_v1(room_id) where retired_at is null;
create unique index multi_seller_admission_v1_active_lot
 on soldkicks_auction_direct.multi_seller_round_admissions_v1(listing_id) where retired_at is null;
alter table soldkicks_auction_direct.multi_seller_admission_control_v1 enable row level security;
alter table soldkicks_auction_direct.multi_seller_round_admissions_v1 enable row level security;
revoke all on soldkicks_auction_direct.multi_seller_admission_control_v1,
 soldkicks_auction_direct.multi_seller_round_admissions_v1 from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.fence_multi_seller_admission_v1()
returns trigger language plpgsql set search_path='' as $f$
begin
 if tg_op='DELETE' then raise exception 'Prepared multi-seller auction must be retained'; end if;
 if old.retired_at is not null or new.retired_at is null
  or (to_jsonb(new)-'retired_at') is distinct from (to_jsonb(old)-'retired_at') then
  raise exception 'Prepared multi-seller auction is immutable'; end if;
 return new;
end;
$f$;
create trigger fence_multi_seller_admission_v1 before update or delete
 on soldkicks_auction_direct.multi_seller_round_admissions_v1 for each row
 execute function soldkicks_auction_direct.fence_multi_seller_admission_v1();
revoke all on function soldkicks_auction_direct.fence_multi_seller_admission_v1() from public,anon,authenticated,service_role;

create function public.soldkicks_auction_read_multi_seller_admission_v1(p_room uuid,p_round uuid,p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $read$
 select jsonb_build_object('roomId',a.room_id,'roundId',a.round_id,'state',
     case when a.retired_at is not null then 'retired' when a.expires_at<=statement_timestamp() then 'expired' else 'preparing' end,
     'serverNow',statement_timestamp(),'startsAt',null::timestamptz,'endsAt',null::timestamptz,
     'openingCents',a.opening_cents,'canBid',false,'readyToBid',false)
 from soldkicks_auction_direct.multi_seller_round_admissions_v1 a
 where a.room_id=p_room and (p_round is null or a.round_id=p_round) and a.seller_id=p_actor
   and soldkicks_auction_direct.multi_seller_verified(p_actor)
 order by a.prepared_at desc,a.round_id desc limit 1
$read$;

-- Actor is derived by a trusted server from the signed session.
-- Lot and seller routing are derived from the preexisting immutable mapping.
create function public.soldkicks_auction_stage_multi_seller_admission_v1(
  p_actor uuid,p_room uuid,p_round uuid,p_listing uuid,p_opening integer
) returns jsonb language plpgsql security definer set search_path='' as $stage$
declare m soldkicks_auction_direct.multi_seller_round_map;
 a soldkicks_auction_direct.multi_seller_round_admissions_v1; t timestamptz;
begin
 if p_opening is null or p_opening not between 500 and 1000000 then return null; end if;
 perform 1 from soldkicks_auction_direct.multi_seller_admission_control_v1 where preparation_open for share;
 if not found then return null; end if;
 perform 1 from soldkicks_auction_direct.multi_seller_mode where round_mapping_open for share;
 if not found then return null; end if;
 select * into m from soldkicks_auction_direct.multi_seller_round_map
 where round_id=p_round and room_id=p_room and listing_id=p_listing and seller_id=p_actor for update;
 if not found or not soldkicks_auction_direct.multi_seller_verified(p_actor)
   or soldkicks_auction_direct.multi_seller_existing(p_actor,m.account_id) then return null; end if;
 perform 1 from public.live_streams where id=p_room and seller_id=p_actor and status in ('preparing','live')
   and moderation_ended_at is null and pinned_listing_id is null for share;
 if not found then return null; end if;
 perform 1 from public.sneaker_listings where id=m.listing_id and seller_id=m.seller_id and listing_type='live_auction'
   and status='queued' and is_official is false and is_dropship is false and stream_id is null and live_auto_payment is false
   and moderated_at is null and live_moderated_at is null for share;
 if not found then return null; end if;
 perform 1 from soldkicks_auction_direct.multi_seller_bindings b where b.seller_id=m.seller_id and b.account_id=m.account_id
   and b.eligible and b.checked_at>clock_timestamp()-interval '5 minutes' for share;
 if not found or exists(select 1 from soldkicks_auction_direct.due_rounds where round_id=m.round_id)
   or exists(select 1 from soldkicks_auction_direct.host_rooms where room_id=m.room_id)
   or exists(select 1 from soldkicks_auction_direct.winner_stock_reservations where listing_id=m.listing_id)
   or exists(select 1 from public.live_bid_holds where listing_id=m.listing_id and released_at is null)
   or exists(select 1 from public.orders where listing_id=m.listing_id and
      (stripe_session_id is not null or stripe_payment_intent_id is not null or status not in ('expired','failed','cancelled')))
   then return null; end if;
 select * into a from soldkicks_auction_direct.multi_seller_round_admissions_v1 where round_id=p_round;
 if found then
  if row(a.seller_id,a.room_id,a.listing_id,a.account_id,a.opening_cents) is distinct from row(p_actor,p_room,p_listing,m.account_id,p_opening)
   then return null; end if;
  return public.soldkicks_auction_read_multi_seller_admission_v1(p_room,p_round,p_actor);
 end if;
 t:=clock_timestamp();
 insert into soldkicks_auction_direct.multi_seller_round_admissions_v1
   values(p_round,p_room,p_listing,p_actor,m.account_id,p_opening,100,t,t+interval '20 minutes',null);
 return public.soldkicks_auction_read_multi_seller_admission_v1(p_room,p_round,p_actor);
exception when unique_violation then return null;
end;
$stage$;

-- Explicit close without depending on sales gates. This retires only a
-- preparation record; it never releases a hold, inventory, order or winner.
create function public.soldkicks_auction_retire_multi_seller_admission_v1(p_actor uuid,p_room uuid,p_round uuid)
returns boolean language plpgsql security definer set search_path='' as $retire$
declare a soldkicks_auction_direct.multi_seller_round_admissions_v1;
begin
 if not exists(select 1 from auth.users where id=p_actor and email_confirmed_at is not null
   and nullif(btrim(email),'') is not null and coalesce(to_jsonb(users)->>'is_anonymous','false')='false') then return false; end if;
 select * into a from soldkicks_auction_direct.multi_seller_round_admissions_v1
   where round_id=p_round and room_id=p_room and seller_id=p_actor for update;
 if not found then return false; end if;
 if a.retired_at is not null then return true; end if;
 -- Future canonical bridges must define their own safely closed terminal state.
 if exists(select 1 from soldkicks_auction_direct.due_rounds where round_id=p_round) then return false; end if;
 update soldkicks_auction_direct.multi_seller_round_admissions_v1 set retired_at=clock_timestamp() where round_id=p_round;
 return true;
end;
$retire$;
revoke all on function public.soldkicks_auction_read_multi_seller_admission_v1(uuid,uuid,uuid),
 public.soldkicks_auction_stage_multi_seller_admission_v1(uuid,uuid,uuid,uuid,integer),
 public.soldkicks_auction_retire_multi_seller_admission_v1(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_read_multi_seller_admission_v1(uuid,uuid,uuid),
 public.soldkicks_auction_stage_multi_seller_admission_v1(uuid,uuid,uuid,uuid,integer),
 public.soldkicks_auction_retire_multi_seller_admission_v1(uuid,uuid,uuid) to service_role;
commit;
