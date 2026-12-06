-- SoldKicks uorfkmptxsgwdkezacyc only. No public bids, orders, inventory or production tables are written.
begin;
do $$ begin
 if to_regclass('soldkicks_direct_qa.fixtures') is null then raise exception 'Missing isolated checkout QA schema'; end if;
end $$;
create schema soldkicks_auction_qa;
revoke all on schema soldkicks_auction_qa from public,anon,authenticated,service_role;

create table soldkicks_auction_qa.rounds (
 id uuid primary key default gen_random_uuid(),
 seller_id uuid not null references public.marketplace_profiles(id),
 seller_account text not null check (seller_account ~ '^acct_[A-Za-z0-9]{4,100}$'),
 starts_at timestamptz not null, ends_at timestamptz not null check (ends_at > starts_at),
 min_cents int not null check(min_cents between 50 and 1000000),
 increment_cents int not null check(increment_cents between 1 and 1000000),
 state text not null default 'open' check(state in ('open','closed','canceled','capturing','paid','failed')),
 top_bid uuid, capture_lease uuid, capture_submitted_at timestamptz,
 check((capture_lease is not null)=(state in ('capturing','paid','failed')))
);
create table soldkicks_auction_qa.participants (
 round_id uuid not null references soldkicks_auction_qa.rounds(id),
 bidder_id uuid not null references public.marketplace_profiles(id),
 stripe_customer text not null check(stripe_customer ~ '^cus_[A-Za-z0-9_]{4,120}$'),
 stripe_method text not null check(stripe_method ~ '^pm_[A-Za-z0-9_]{4,120}$'),
 primary key(round_id,bidder_id),
 unique(round_id,stripe_customer),
 unique(round_id,stripe_method)
);
create table soldkicks_auction_qa.attempts (
 id uuid primary key,
 round_id uuid not null,
 bidder_id uuid not null,
 amount_cents int not null check(amount_cents between 50 and 1000000),
 stripe_customer text not null, stripe_method text not null,
 intent_id text unique check(intent_id ~ '^pi_[A-Za-z0-9_]{4,120}$'),
 state text not null default 'reserved' check(state in ('reserved','bound','accepted','release_queued','released','paid','failed')),
 authorized_cents int check(authorized_cents between 0 and amount_cents),
 created_at timestamptz not null default clock_timestamp(),
 foreign key(round_id,bidder_id) references soldkicks_auction_qa.participants(round_id,bidder_id),
 unique(round_id,id),
 check((state='reserved') = (intent_id is null))
);
alter table soldkicks_auction_qa.rounds add foreign key(id,top_bid)
 references soldkicks_auction_qa.attempts(round_id,id);
alter table soldkicks_auction_qa.rounds enable row level security;
alter table soldkicks_auction_qa.participants enable row level security;
alter table soldkicks_auction_qa.attempts enable row level security;
revoke all on all tables in schema soldkicks_auction_qa from public,anon,authenticated,service_role;

create function soldkicks_auction_qa.bid_json(a soldkicks_auction_qa.attempts,r soldkicks_auction_qa.rounds)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',a.id,'auctionId',a.round_id,'bidderId',a.bidder_id,
 'amountCents',a.amount_cents,'stripeCustomerId',a.stripe_customer,'paymentMethodId',a.stripe_method,
 'sellerAccountId',r.seller_account,'intentId',a.intent_id,'currency','usd','livemode',false,'isOfficial',false)
$$;

-- The only public entry point. It is uncallable by clients; the server passes an authenticated actor
-- or, for signed reconciliation only, the connected account/event intent verified with Stripe.
create function public.soldkicks_auction_sandbox_dispatch(op text,arg jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 r soldkicks_auction_qa.rounds;
 a soldkicks_auction_qa.attempts;
 p soldkicks_auction_qa.participants;
 rid uuid; aid uuid; actor uuid; cents int; held int; is_eligible boolean;
begin
 if op not in ('fixture','reserve','bind','finalize','close','claim','claim_event','settle','capture_submitted','release_list','release_done','restart')
 or jsonb_typeof(arg) is distinct from 'object' then return null; end if;
 rid:=(arg->>'roundId')::uuid; aid:=(arg->>'bidId')::uuid; actor:=(arg->>'actorId')::uuid;
 -- Acquire the round lock first for every mutation, including operations keyed on an attempt.
 if rid is null and aid is not null then
  select round_id into rid from soldkicks_auction_qa.attempts where id=aid;
 end if;
 select * into r from soldkicks_auction_qa.rounds where id=rid for update;
 if not found or r.seller_account is distinct from arg->>'sellerAccountId' then return null; end if;
 if aid is not null then select * into a from soldkicks_auction_qa.attempts where id=aid and round_id=rid; end if;
 if op in ('fixture','reserve') then
  if actor is null or actor=r.seller_id or r.state<>'open' or clock_timestamp()<r.starts_at or clock_timestamp()>=r.ends_at then return null; end if;
  select * into p from soldkicks_auction_qa.participants where round_id=rid and bidder_id=actor;
  if not found then return null; end if;
  if op='fixture' then
   return jsonb_build_object('customerId',p.stripe_customer,'paymentMethodId',p.stripe_method);
  end if;
  cents:=(arg->>'amountCents')::int;
  if aid is null or cents is null or cents>1000000 or cents<r.min_cents then return null; end if;
  if a.id is not null then
   if a.bidder_id=actor and a.amount_cents=cents and a.state in ('reserved','bound') and
       a.stripe_customer=p.stripe_customer and a.stripe_method=p.stripe_method then
    return jsonb_build_object('state','reserved');
   end if;
   return null;
  end if;
  if r.top_bid is not null and not exists(select 1 from soldkicks_auction_qa.attempts b where b.id=r.top_bid and cents>=b.amount_cents+r.increment_cents) then return null; end if;
  insert into soldkicks_auction_qa.attempts(id,round_id,bidder_id,amount_cents,stripe_customer,stripe_method)
    values(aid,rid,actor,cents,p.stripe_customer,p.stripe_method) on conflict do nothing;
  if not found then return null; end if;
  return jsonb_build_object('state','reserved');
 elsif op='bind' then
  if a.id is null or a.bidder_id is distinct from actor or (arg->>'intentId') is null then return null; end if;
  if a.state='bound' and a.intent_id=arg->>'intentId' then return 'true'::jsonb; end if;
  if a.state<>'reserved' then return null; end if;
  -- If the round ended while creating the intent, retain its ID but prevent authorization.
  if r.state<>'open' or clock_timestamp()>=r.ends_at then
   update soldkicks_auction_qa.attempts set intent_id=arg->>'intentId',state='release_queued' where id=aid;
   return null;
  end if;
  update soldkicks_auction_qa.attempts set intent_id=arg->>'intentId',state='bound' where id=aid;
  return 'true'::jsonb;
 elsif op='finalize' then
  if a.id is null or a.bidder_id is distinct from actor or a.intent_id is null or a.intent_id is distinct from arg->>'intentId' then return null; end if;
  if a.state='accepted' and r.top_bid=aid then return jsonb_build_object('state','accepted'); end if;
  if a.state in ('release_queued','released') then return jsonb_build_object('state','release_queued'); end if;
  if a.state<>'bound' then return null; end if;
  held:=(arg->>'authorizedCents')::int;
  is_eligible:=arg->'authorized'='true'::jsonb and held=a.amount_cents and r.state='open' and clock_timestamp()<r.ends_at
   and (r.top_bid is null or exists(select 1 from soldkicks_auction_qa.attempts b where b.id=r.top_bid and a.amount_cents>=b.amount_cents+r.increment_cents));
  if is_eligible then
   update soldkicks_auction_qa.attempts set state='release_queued' where id=r.top_bid and state='accepted';
   update soldkicks_auction_qa.attempts set authorized_cents=held,state='accepted' where id=aid;
   update soldkicks_auction_qa.rounds set top_bid=aid where id=rid;
   return jsonb_build_object('state','accepted');
  end if;
  update soldkicks_auction_qa.attempts set authorized_cents=0,state='release_queued' where id=aid;
  return jsonb_build_object('state','release_queued');
 elsif op in ('close','claim','capture_submitted','release_list','release_done','restart') then
  if actor is null or actor<>r.seller_id then return null; end if;
  if op='close' then
   if r.state<>'open' then return null; end if;
   if arg->'cancel'='true'::jsonb then
    update soldkicks_auction_qa.rounds set state='canceled',top_bid=null where id=rid;
    update soldkicks_auction_qa.attempts set state='release_queued' where round_id=rid and state in ('bound','accepted');
    return jsonb_build_object('state','canceled');
   end if;
   if clock_timestamp()<r.ends_at then return null; end if;
   update soldkicks_auction_qa.rounds set state='closed' where id=rid;
   update soldkicks_auction_qa.attempts set state='release_queued' where round_id=rid and state='bound';
   return jsonb_build_object('state','closed');
  elsif op='claim' then
   if r.state not in ('closed','capturing') or r.top_bid is null then return null; end if;
   if r.state='closed' then
    update soldkicks_auction_qa.rounds set state='capturing',capture_lease=gen_random_uuid() where id=rid returning * into r;
   end if;
   select * into a from soldkicks_auction_qa.attempts where id=r.top_bid and state='accepted' and authorized_cents=amount_cents;
   if not found then raise exception 'Invalid winning hold'; end if;
   return jsonb_build_object('bid',soldkicks_auction_qa.bid_json(a,r),'lease',r.capture_lease,'lockedWinnerBidId',r.top_bid);
  elsif op='capture_submitted' then
   update soldkicks_auction_qa.rounds set capture_submitted_at=coalesce(capture_submitted_at,clock_timestamp())
     where id=rid and state='capturing' and top_bid=aid and capture_lease=(arg->>'lease')::uuid
     and a.intent_id is not null and a.intent_id=arg->>'intentId';
   return to_jsonb(found);
  elsif op='release_list' then
   return coalesce((select jsonb_agg(soldkicks_auction_qa.bid_json(t.attempt,r)) from
     (select at as attempt from soldkicks_auction_qa.attempts at where at.round_id=rid and at.state='release_queued' order by at.created_at limit 20) t),'[]'::jsonb);
  elsif op='release_done' then
   update soldkicks_auction_qa.attempts set state='released' where id=aid and round_id=rid and state='release_queued'
     and intent_id=arg->>'intentId' and (r.top_bid is null or r.top_bid<>aid);
   return to_jsonb(found);
  else
   return jsonb_build_object('canRestartOrRelist',r.state in ('failed','canceled') or (r.state='closed' and r.top_bid is null));
  end if;
 elsif op='claim_event' then
  if r.state not in ('capturing','paid','failed') or a.id is null or a.id is distinct from r.top_bid or a.intent_id is null or a.intent_id is distinct from arg->>'intentId' then return null; end if;
  return jsonb_build_object('bid',soldkicks_auction_qa.bid_json(a,r),'lease',r.capture_lease,'lockedWinnerBidId',r.top_bid);
 elsif op='settle' then
  if a.id is null or a.id is distinct from r.top_bid or a.intent_id is null or a.intent_id is distinct from arg->>'intentId'
   or r.capture_lease is null or r.capture_lease is distinct from (arg->>'lease')::uuid or (arg->>'status') is null or (arg->>'status') not in ('paid','failed') then return null; end if;
  if r.state in ('paid','failed') then
   if r.state=arg->>'status' then return to_jsonb('duplicate'::text); end if;
   return 'false'::jsonb;
  end if;
  if r.state<>'capturing' then return null; end if;
  update soldkicks_auction_qa.attempts set state=arg->>'status' where id=aid and state='accepted';
  if not found then return null; end if;
  update soldkicks_auction_qa.rounds set state=arg->>'status' where id=rid;
  return 'true'::jsonb;
 end if;
 return null;
end $$;
revoke all on function public.soldkicks_auction_sandbox_dispatch(text,jsonb) from public,anon,authenticated;
grant execute on function public.soldkicks_auction_sandbox_dispatch(text,jsonb) to service_role;
commit;
