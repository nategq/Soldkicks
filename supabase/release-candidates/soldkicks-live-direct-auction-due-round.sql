-- DORMANT additive candidate for the de9d292/739ccdf claims ledger.
-- No routes, trigger on a shared table, provider calls or production feature flags.
-- Before use, integrate only the trusted direct-auction writer (never legacy bids).
begin;

create table soldkicks_auction_direct.due_rounds (
  round_id uuid primary key,
  room_id uuid not null,
  listing_id uuid not null,
  seller_id uuid not null,
  seller_account text not null check(seller_account~'^acct_[A-Za-z0-9]{4,120}$'
    and seller_account<>'acct_1UhWcfL3kS8Xmdg8'),
  opened_at timestamptz not null check(isfinite(opened_at)),
  closes_at timestamptz not null check(isfinite(closes_at) and closes_at>opened_at),
  state text not null default 'open' check(state in ('open','claimed','no_bid','canceled')),
  opening_cents integer not null default 50 check(opening_cents between 50 and 1000000),
  increment_cents integer not null default 1 check(increment_cents between 1 and 1000000)
);
create index soldkicks_direct_auction_due on soldkicks_auction_direct.due_rounds(closes_at,round_id)
  where state='open';
create unique index soldkicks_direct_auction_one_active_per_room on soldkicks_auction_direct.due_rounds(room_id)
  where state in ('open','claimed');
create unique index soldkicks_direct_auction_one_active_per_listing on soldkicks_auction_direct.due_rounds(listing_id)
  where state in ('open','claimed');

-- Round identity/deadline are fixed when published. The future terminal
-- transaction, not this candidate, controls releasing the room/listing lock.
create function soldkicks_auction_direct.fence_due_round()
returns trigger language plpgsql set search_path='' as $round$
begin
  if tg_op='DELETE' then raise exception 'Auction round must be retained'; end if;
  if row(new.round_id,new.room_id,new.listing_id,new.seller_id,new.seller_account,new.opening_cents,new.increment_cents,new.opened_at,new.closes_at)
      is distinct from row(old.round_id,old.room_id,old.listing_id,old.seller_id,old.seller_account,old.opening_cents,old.increment_cents,old.opened_at,old.closes_at)
    or old.state<>'open' or new.state not in ('claimed','no_bid','canceled')
    then raise exception 'Auction round cannot change'; end if;
  return new;
end;
$round$;
create trigger soldkicks_direct_due_round_fence before update or delete on soldkicks_auction_direct.due_rounds
  for each row execute function soldkicks_auction_direct.fence_due_round();

-- Trusted writer inserts a buyer's exact signed, fresh seller-scoped $10
-- authorization-and-release proof, not a SetupIntent alone or a failed check.
-- Persist only private identifiers/status; no shipping or card fields.
create table soldkicks_auction_direct.entry_evidence (
  round_id uuid not null references soldkicks_auction_direct.due_rounds(round_id),
  buyer_id uuid not null,
  consent_id uuid not null,
  seller_account text not null,
  intent_id text not null unique check(intent_id~'^pi_[A-Za-z0-9_]{4,120}$'),
  currency text not null check(currency='usd'),
  authorized_cents integer not null check(authorized_cents=1000),
  released_cents integer not null check(released_cents=1000),
  captured_cents integer not null check(captured_cents=0),
  livemode boolean not null check(livemode),
  checked_at timestamptz not null check(isfinite(checked_at)),
  primary key(round_id,buyer_id),
  unique(round_id,buyer_id,consent_id)
);

-- Written only as part of accepting a direct-auction bid, serialized by round.
-- Unique accepted amounts encode a strict price raise, not a client tie-break.
create table soldkicks_auction_direct.accepted_bids (
  bid_id uuid primary key,
  round_id uuid not null,
  buyer_id uuid not null,
  consent_id uuid not null,
  amount_cents integer not null check(amount_cents between 50 and 1000000),
  accepted_at timestamptz not null default clock_timestamp() check(isfinite(accepted_at)),
  foreign key(round_id,buyer_id,consent_id)
    references soldkicks_auction_direct.entry_evidence(round_id,buyer_id,consent_id),
  unique(round_id,amount_cents)
);
alter table soldkicks_auction_direct.due_rounds enable row level security;
alter table soldkicks_auction_direct.entry_evidence enable row level security;
alter table soldkicks_auction_direct.accepted_bids enable row level security;
revoke all on soldkicks_auction_direct.due_rounds,soldkicks_auction_direct.entry_evidence,
  soldkicks_auction_direct.accepted_bids from public,anon,authenticated,service_role;

create function soldkicks_auction_direct.check_new_winner_source()
returns trigger language plpgsql set search_path='' as $verify$
declare r soldkicks_auction_direct.due_rounds%rowtype; t timestamptz; last_cents integer;
begin
  if tg_op<>'INSERT' then raise exception 'Auction evidence is immutable'; end if;
  select * into r from soldkicks_auction_direct.due_rounds where round_id=new.round_id for update;
  t:=clock_timestamp();
  if not found or r.state<>'open' or t<r.opened_at or t>=r.closes_at or new.buyer_id=r.seller_id then
    raise exception 'Auction does not accept evidence';
  end if;
  if tg_table_name='entry_evidence' then
    if new.seller_account<>r.seller_account or new.checked_at<r.opened_at or new.checked_at>t then
      raise exception 'Auction entry is out of scope';
    end if;
  else
    new.accepted_at:=t;
    select max(amount_cents) into last_cents from soldkicks_auction_direct.accepted_bids where round_id=r.round_id;
    if last_cents is not null and new.amount_cents<=last_cents then raise exception 'Bid no longer raises the price'; end if;
    if new.amount_cents<coalesce(last_cents+r.increment_cents,r.opening_cents) then
      raise exception 'Bid is below the current amount';
    end if;
  end if;
  return new;
end;
$verify$;
create trigger soldkicks_direct_entry_source_guard before insert or update or delete on soldkicks_auction_direct.entry_evidence
  for each row execute function soldkicks_auction_direct.check_new_winner_source();
create trigger soldkicks_direct_bid_source_guard before insert or update or delete on soldkicks_auction_direct.accepted_bids
  for each row execute function soldkicks_auction_direct.check_new_winner_source();

create function public.soldkicks_auction_list_due_rounds(p_limit integer default 15)
returns table(round_id uuid) language sql volatile security definer set search_path='' as $due$
  select r.round_id from soldkicks_auction_direct.due_rounds r
    where r.state='open' and r.closes_at<=statement_timestamp() and p_limit between 1 and 30
    order by r.closes_at,r.round_id limit least(greatest(coalesce(p_limit,0),0),30)
$due$;
revoke all on function public.soldkicks_auction_list_due_rounds(integer) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_list_due_rounds(integer) to service_role;

-- Scheduler submits only a round UUID. Clock, seller, buyer, highest amount and
-- consent come from locked private rows. No provider action or public order.
create function public.soldkicks_auction_acquire_due_round(p_round uuid)
returns jsonb language plpgsql security definer set search_path='' as $claim$
declare r soldkicks_auction_direct.due_rounds%rowtype;
  b soldkicks_auction_direct.accepted_bids%rowtype;
  e soldkicks_auction_direct.entry_evidence%rowtype;
  c soldkicks_auction_direct.claims%rowtype;
begin
  select * into r from soldkicks_auction_direct.due_rounds where round_id=p_round for update;
  if not found or r.state='canceled' then return jsonb_build_object('outcome','unavailable'); end if;
  if r.state='no_bid' then return jsonb_build_object('outcome','no_bid'); end if;
  if r.state='open' then
    if clock_timestamp()<r.closes_at then return jsonb_build_object('outcome','not_due'); end if;
    select * into b from soldkicks_auction_direct.accepted_bids where round_id=r.round_id
      order by amount_cents desc limit 1;
    if not found then
      update soldkicks_auction_direct.due_rounds set state='no_bid' where round_id=r.round_id;
      return jsonb_build_object('outcome','no_bid');
    end if;
    select * into e from soldkicks_auction_direct.entry_evidence where round_id=r.round_id and buyer_id=b.buyer_id;
    if not found or b.buyer_id=r.seller_id or b.accepted_at<r.opened_at or b.accepted_at>=r.closes_at or
      e.seller_account<>r.seller_account or e.consent_id<>b.consent_id or
      e.checked_at<r.opened_at or e.checked_at>b.accepted_at then
      return jsonb_build_object('outcome','manual_review');
    end if;
    insert into soldkicks_auction_direct.claims(round_id,bid_id,claim_key,consent_id,buyer_id,seller_id,seller_account,amount_cents)
      values(r.round_id,b.bid_id,gen_random_uuid(),b.consent_id,b.buyer_id,r.seller_id,r.seller_account,b.amount_cents)
      returning * into c;
    update soldkicks_auction_direct.due_rounds set state='claimed' where round_id=r.round_id;
    return jsonb_build_object('outcome','claimed','roundId',c.round_id,'claimKey',c.claim_key);
  end if;
  select * into c from soldkicks_auction_direct.claims where round_id=r.round_id and seller_id=r.seller_id
    and seller_account=r.seller_account;
  if not found then return jsonb_build_object('outcome','manual_review'); end if;
  -- Never replay a charge instruction merely because the timer fires again.
  return jsonb_build_object('outcome','existing_claim','roundId',c.round_id,'claimKey',c.claim_key,'state',c.state);
exception when unique_violation then
  -- Roll back the new claim/round change as one unit on any conflicting mapping.
  return jsonb_build_object('outcome','manual_review');
end;
$claim$;
revoke all on function public.soldkicks_auction_acquire_due_round(uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_acquire_due_round(uuid) to service_role;

commit;
