-- Dormant multi-seller mapping candidate after canonical SoldKicks schema.
-- It does not change legacy/pilot routing, card controls, rounds, claims,
-- orders or payouts. Its two private opt-ins start closed.
begin;
set local lock_timeout='3s';
set local statement_timeout='12s';
create table soldkicks_auction_direct.multi_seller_mode(
 singleton boolean primary key check(singleton),
 onboarding_open boolean not null default false,
 round_mapping_open boolean not null default false
);
insert into soldkicks_auction_direct.multi_seller_mode(singleton) values(true);
create table soldkicks_auction_direct.multi_seller_bindings(
 seller_id uuid primary key references public.marketplace_profiles(id),
 consent_version text not null check(consent_version='soldkicks_live_direct_marketplace_v1'),
 request_key uuid not null unique default gen_random_uuid(),
 reserved_at timestamptz not null default clock_timestamp() check(isfinite(reserved_at)),
 account_id text unique check(account_id~'^acct_[A-Za-z0-9]{4,120}$' and account_id<>'acct_1UhWcfL3kS8Xmdg8'),
 attached_at timestamptz,
 eligible boolean not null default false,
 checked_at timestamptz,
 unique(seller_id,account_id),
 check((account_id is null)=(attached_at is null)),
 check(not eligible or (account_id is not null and checked_at is not null))
);
create table soldkicks_auction_direct.multi_seller_round_map(
 round_id uuid primary key,
 room_id uuid not null references public.live_streams(id),
 listing_id uuid not null references public.sneaker_listings(id),
 seller_id uuid not null,
 account_id text not null,
 frozen_at timestamptz not null default clock_timestamp(),
 foreign key(seller_id,account_id) references soldkicks_auction_direct.multi_seller_bindings(seller_id,account_id)
);
alter table soldkicks_auction_direct.multi_seller_mode enable row level security;
alter table soldkicks_auction_direct.multi_seller_bindings enable row level security;
alter table soldkicks_auction_direct.multi_seller_round_map enable row level security;
revoke all on soldkicks_auction_direct.multi_seller_mode,soldkicks_auction_direct.multi_seller_bindings,
 soldkicks_auction_direct.multi_seller_round_map from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.multi_seller_fence()
returns trigger language plpgsql set search_path='' as $f$
begin
 if tg_op='DELETE' or tg_table_name='multi_seller_round_map' then
   raise exception 'Multi-seller binding must be retained'; end if;
 if row(new.seller_id,new.consent_version,new.request_key,new.reserved_at)
     is distinct from row(old.seller_id,old.consent_version,old.request_key,old.reserved_at)
   or (old.account_id is not null and row(new.account_id,new.attached_at)
     is distinct from row(old.account_id,old.attached_at)) then
   raise exception 'Multi-seller account binding cannot be redirected'; end if;
 return new;
end;
$f$;
create trigger multi_seller_binding_fence before update or delete on soldkicks_auction_direct.multi_seller_bindings
 for each row execute function soldkicks_auction_direct.multi_seller_fence();
create trigger multi_seller_round_fence before update or delete on soldkicks_auction_direct.multi_seller_round_map
 for each row execute function soldkicks_auction_direct.multi_seller_fence();
revoke all on function soldkicks_auction_direct.multi_seller_fence() from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.multi_seller_verified(p_actor uuid)
returns boolean language sql stable set search_path='' as $f$
 select exists(select 1 from auth.users u join public.marketplace_profiles m on m.id=u.id
   where u.id=p_actor and u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null
   and coalesce(to_jsonb(u)->>'is_anonymous','false')='false'
   and public.marketplace_account_is_banned(u.id) is false
   and public.marketplace_user_trade_restricted(u.id) is false)
$f$;
create function soldkicks_auction_direct.multi_seller_existing(p_actor uuid,p_account text default null)
returns boolean language sql stable set search_path='' as $f$
 select exists(select 1 from public.marketplace_profiles m where
    (m.id=p_actor and (m.stripe_account_id is not null or m.stripe_preview_account_id is not null))
     or (p_account is not null and p_account in (m.stripe_account_id,m.stripe_preview_account_id)))
   or exists(select 1 from public.soldkicks_live_direct_seller_pilot p
       where p.profile_id=p_actor or p.stripe_account_id=p_account)
   or exists(select 1 from public.sneaker_listings l where l.seller_id=p_actor and l.is_official)
$f$;
revoke all on function soldkicks_auction_direct.multi_seller_verified(uuid),
 soldkicks_auction_direct.multi_seller_existing(uuid,text) from public,anon,authenticated,service_role;

create function public.soldkicks_auction_read_multi_seller_enrollment(p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select case when not soldkicks_auction_direct.multi_seller_verified(p_actor)
      or not exists(select 1 from soldkicks_auction_direct.multi_seller_mode where onboarding_open) then null
   when soldkicks_auction_direct.multi_seller_existing(p_actor,b.account_id) then jsonb_build_object('sellerId',p_actor,'state','existing_connection_review')
   when b.seller_id is null then jsonb_build_object('sellerId',p_actor,'state','not_enrolled')
   when b.account_id is null and b.reserved_at<=statement_timestamp()-interval '30 minutes'
      then jsonb_build_object('sellerId',p_actor,'state','reservation_review')
   else jsonb_build_object('sellerId',p_actor,'requestKey',b.request_key,'accountId',b.account_id,
      'reservedAt',b.reserved_at,'state',case when b.account_id is null then 'reserved' else 'bound' end) end
 from (values(1)) unused(i)
 left join soldkicks_auction_direct.multi_seller_bindings b on b.seller_id=p_actor
$f$;

create function public.soldkicks_auction_reserve_multi_seller(p_actor uuid,p_consent text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare state jsonb;
begin
 if p_consent is distinct from 'soldkicks_live_direct_marketplace_v1' then return null; end if;
 perform 1 from soldkicks_auction_direct.multi_seller_mode where onboarding_open for share;
 if not found then return null; end if;
 -- Serialize setup per marketplace profile; never reserve for browser-supplied Stripe IDs.
 perform 1 from public.marketplace_profiles where id=p_actor for update;
 if not found then return null; end if;
 state:=public.soldkicks_auction_read_multi_seller_enrollment(p_actor);
 if state->>'state'='not_enrolled' then
   insert into soldkicks_auction_direct.multi_seller_bindings(seller_id,consent_version) values(p_actor,p_consent)
     on conflict(seller_id) do nothing;
   state:=public.soldkicks_auction_read_multi_seller_enrollment(p_actor);
 end if;
 return case when state->>'state' in ('reserved','bound') then state else null end;
end;
$f$;

-- The trusted onboarding port supplies only the provider ID returned for
-- this reserved idempotency token, after exact live account metadata checks.
create function public.soldkicks_auction_bind_multi_seller(p_actor uuid,p_request_key uuid,p_account text)
returns boolean language plpgsql security definer set search_path='' as $f$
declare b soldkicks_auction_direct.multi_seller_bindings;
begin
 if p_account is null or p_account!~'^acct_[A-Za-z0-9]{4,120}$' or p_account='acct_1UhWcfL3kS8Xmdg8' then return false; end if;
 perform 1 from soldkicks_auction_direct.multi_seller_mode where onboarding_open for share;
 if not found then return false; end if;
 perform 1 from public.marketplace_profiles where id=p_actor for update;
 if not found or not soldkicks_auction_direct.multi_seller_verified(p_actor)
   or soldkicks_auction_direct.multi_seller_existing(p_actor,p_account) then return false; end if;
 select * into b from soldkicks_auction_direct.multi_seller_bindings where seller_id=p_actor for update;
 if not found or b.request_key is distinct from p_request_key then return false; end if;
 if b.account_id is not null then return b.account_id=p_account; end if;
 if b.reserved_at<=clock_timestamp()-interval '30 minutes' then return false; end if;
 update soldkicks_auction_direct.multi_seller_bindings set account_id=p_account,attached_at=clock_timestamp() where seller_id=p_actor;
 return true;
exception when unique_violation then return false;
end;
$f$;

create function public.soldkicks_auction_read_multi_seller_binding(p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('sellerId',seller_id,'accountId',account_id,'scope',consent_version,'kind','independent',
    'approved',eligible and checked_at>statement_timestamp()-interval '5 minutes',
    'tradeAllowed',soldkicks_auction_direct.multi_seller_verified(seller_id)
       and not soldkicks_auction_direct.multi_seller_existing(seller_id,account_id))
 from soldkicks_auction_direct.multi_seller_bindings where seller_id=p_actor and account_id is not null
$f$;

-- Cache one short-lived provider eligibility attestation. Browser never receives RPC grant.
create function public.soldkicks_auction_record_multi_seller_eligibility(p_actor uuid,p_account text,p_eligible boolean)
returns boolean language plpgsql security definer set search_path='' as $f$
begin
 if p_eligible is null then return false; end if;
 if p_eligible and (not exists(select 1 from soldkicks_auction_direct.multi_seller_mode where onboarding_open)
   or not soldkicks_auction_direct.multi_seller_verified(p_actor)
   or soldkicks_auction_direct.multi_seller_existing(p_actor,p_account)) then return false; end if;
 update soldkicks_auction_direct.multi_seller_bindings set eligible=p_eligible,checked_at=clock_timestamp()
 where seller_id=p_actor and account_id=p_account;
 return found;
end;
$f$;

-- Mapping only: never creates or mutates live rooms, listings or due rounds.
-- This dormant lane cannot admit a bidder or act on existing legacy rounds.
create function public.soldkicks_auction_freeze_multi_seller_round(p_actor uuid,p_room uuid,p_round uuid,p_listing uuid)
returns boolean language plpgsql security definer set search_path='' as $f$
declare b soldkicks_auction_direct.multi_seller_bindings; r soldkicks_auction_direct.multi_seller_round_map;
begin
 if p_round is null then return false; end if;
 perform 1 from soldkicks_auction_direct.multi_seller_mode where round_mapping_open for share;
 if not found then return false; end if;
 select * into r from soldkicks_auction_direct.multi_seller_round_map where round_id=p_round;
 if found then return row(r.room_id,r.seller_id,r.listing_id) is not distinct from row(p_room,p_actor,p_listing); end if;
 if exists(select 1 from soldkicks_auction_direct.due_rounds where round_id=p_round)
   or exists(select 1 from soldkicks_auction_direct.host_rooms where room_id=p_room) then return false; end if;
 perform 1 from public.live_streams where id=p_room and seller_id=p_actor and status in ('preparing','live')
   and moderation_ended_at is null and pinned_listing_id is null for share;
 if not found then return false; end if;
 perform 1 from public.sneaker_listings where id=p_listing and seller_id=p_actor and listing_type='live_auction'
   and status='queued' and is_official is false and is_dropship is false and stream_id is null and live_auto_payment is false
   and moderated_at is null and live_moderated_at is null for share;
 if not found then return false; end if;
 select * into b from soldkicks_auction_direct.multi_seller_bindings
 where seller_id=p_actor and eligible and checked_at>clock_timestamp()-interval '5 minutes' for share;
 if not found or not soldkicks_auction_direct.multi_seller_verified(p_actor)
   or soldkicks_auction_direct.multi_seller_existing(p_actor,b.account_id) then return false; end if;
 insert into soldkicks_auction_direct.multi_seller_round_map(round_id,room_id,listing_id,seller_id,account_id)
 values(p_round,p_room,p_listing,p_actor,b.account_id);
 return true;
exception when unique_violation then return false;
end;
$f$;

create function public.soldkicks_auction_read_multi_seller_round(p_room uuid,p_round uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select jsonb_build_object('roomId',room_id,'roundId',round_id,'sellerId',seller_id,'accountId',account_id,
    'kind','independent','immutable',true)
 from soldkicks_auction_direct.multi_seller_round_map where room_id=p_room and round_id=p_round
$f$;

-- For future signed terminal integration only. Never use a current binding
-- to replace the historical seller/account, even if now unapproved.
create function public.soldkicks_auction_read_multi_seller_claim(p_round uuid,p_claim uuid)
returns jsonb language sql stable security definer set search_path='' as $f$
 select q.payload || jsonb_build_object('roomId',m.room_id)
 from soldkicks_auction_direct.multi_seller_round_map m
 join soldkicks_auction_direct.due_rounds r on r.round_id=m.round_id and r.room_id=m.room_id and r.listing_id=m.listing_id
 join soldkicks_auction_direct.claims c on c.round_id=m.round_id and c.seller_id=m.seller_id and c.seller_account=m.account_id
 cross join lateral(select public.soldkicks_auction_read_exact_claim(p_round,p_claim) payload) q
 where m.round_id=p_round and c.claim_key=p_claim and q.payload is not null
$f$;

do $privileges$
declare f text;
begin
 for f in select unnest(array['read_multi_seller_enrollment(uuid)','reserve_multi_seller(uuid,text)','bind_multi_seller(uuid,uuid,text)',
     'read_multi_seller_binding(uuid)','record_multi_seller_eligibility(uuid,text,boolean)',
     'freeze_multi_seller_round(uuid,uuid,uuid,uuid)','read_multi_seller_round(uuid,uuid)','read_multi_seller_claim(uuid,uuid)']) loop
   execute 'revoke all on function public.soldkicks_auction_'||f||' from public,anon,authenticated,service_role';
   execute 'grant execute on function public.soldkicks_auction_'||f||' to service_role';
 end loop;
end;
$privileges$;
commit;
