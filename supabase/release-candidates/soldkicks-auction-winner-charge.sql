-- Isolated SoldKicks Sandbox candidate. This file is intentionally not an app migration.
begin;
do $$ begin
 if to_regclass('soldkicks_auction_qa.rounds') is null then raise exception 'Missing isolated auction QA schema'; end if;
end $$;
create schema soldkicks_winner_qa;
revoke all on schema soldkicks_winner_qa from public,anon,authenticated,service_role;

create table soldkicks_winner_qa.rounds (
 id uuid primary key default gen_random_uuid(),
 seller_id uuid not null references public.marketplace_profiles(id),
 seller_account text not null check(seller_account ~ '^acct_[A-Za-z0-9]{4,100}$'),
 starts_at timestamptz not null, ends_at timestamptz not null check(ends_at>starts_at and ends_at-starts_at<=interval '1 hour'),
 min_cents int not null check(min_cents between 50 and 1000000),
 increment_cents int not null check(increment_cents between 1 and 1000000),
 state text not null default 'open' check(state in ('open','closed','charging','paid','failed','canceled')),
 top_bid uuid, intent_id text unique check(intent_id ~ '^pi_[A-Za-z0-9_]{4,120}$'),
 claim_key uuid, relist_id uuid unique references soldkicks_winner_qa.rounds(id),
 check((claim_key is not null)=(state in ('charging','paid','failed'))),
 check(intent_id is null or claim_key is not null)
);
create table soldkicks_winner_qa.consents (
 seller_account text not null, buyer_id uuid not null references public.marketplace_profiles(id),
 customer_id text not null check(customer_id ~ '^cus_[A-Za-z0-9_]{4,120}$'),
 session_id text unique check(session_id ~ '^cs_test_[A-Za-z0-9_]{4,120}$'),
 consent_id uuid, version text, accepted_at timestamptz,
 primary key(seller_account,buyer_id), unique(seller_account,customer_id)
);
create table soldkicks_winner_qa.bids (
 id uuid primary key, round_id uuid not null references soldkicks_winner_qa.rounds(id),
 buyer_id uuid not null references public.marketplace_profiles(id), amount_cents int not null check(amount_cents between 50 and 1000000),
 customer_id text not null, method_id text not null check(method_id ~ '^pm_[A-Za-z0-9_]{4,120}$'), consent_id uuid not null,
 unique(round_id,id)
);
create table soldkicks_winner_qa.card_checks (
 round_id uuid not null references soldkicks_winner_qa.rounds(id),
 buyer_id uuid not null references public.marketplace_profiles(id),
 id uuid not null unique default gen_random_uuid(),
 consent_id uuid not null, customer_id text not null, method_id text not null,
 intent_id text unique check(intent_id ~ '^pi_[A-Za-z0-9_]{4,120}$'),
 state text not null default 'pending' check(state in ('pending','approved','passed','failed')),
 check(state='pending' or intent_id is not null),
 primary key(round_id,buyer_id)
);
alter table soldkicks_winner_qa.card_checks enable row level security;
alter table soldkicks_winner_qa.rounds add foreign key(id,top_bid) references soldkicks_winner_qa.bids(round_id,id);
alter table soldkicks_winner_qa.rounds enable row level security;
alter table soldkicks_winner_qa.consents enable row level security;
alter table soldkicks_winner_qa.bids enable row level security;
revoke all on all tables in schema soldkicks_winner_qa from public,anon,authenticated,service_role;

create function public.soldkicks_winner_charge_qa(op text,arg jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r soldkicks_winner_qa.rounds; b soldkicks_winner_qa.bids; c soldkicks_winner_qa.consents;
 k soldkicks_winner_qa.card_checks;
 actor uuid := (arg->>'actorId')::uuid; rid uuid := (arg->>'roundId')::uuid;
 bid uuid := (arg->>'bidId')::uuid; consent uuid := (arg->>'consentId')::uuid;
 acct text := arg->>'sellerAccountId'; intent text := arg->>'intentId';
 amt int := (arg->>'amountCents')::int; outcome text := arg->>'outcome'; replacement uuid;
begin
 if op in ('consent','save_setup') then
   select * into c from soldkicks_winner_qa.consents where seller_account=acct and buyer_id=actor for update;
   if not found then return null; end if;
   if op='save_setup' then
     if consent is null or arg->>'sessionId' is null or arg->>'version' is distinct from 'winner-charge-v1' then return null; end if;
     -- Do not strand a bound, unresolved card check or change a winning card
     -- mid-round. Old rounds can still be reconciled with the recorded intent.
     if exists(select 1 from soldkicks_winner_qa.card_checks existing_check join soldkicks_winner_qa.rounds ar on ar.id=existing_check.round_id
       where ar.seller_account=acct and existing_check.buyer_id=actor and
         ((existing_check.intent_id is not null and existing_check.state in ('pending','approved')) or
          (ar.state='open' and clock_timestamp()<ar.ends_at))) then return null; end if;
     update soldkicks_winner_qa.consents set session_id=arg->>'sessionId',consent_id=consent,version=arg->>'version',
       accepted_at=clock_timestamp() where seller_account=acct and buyer_id=actor;
     return 'true'::jsonb;
   end if;
   return jsonb_build_object('customerId',c.customer_id,'consentId',c.consent_id,'sessionId',c.session_id,'version',c.version);
 end if;
 select * into r from soldkicks_winner_qa.rounds where id=rid for update;
 if not found or r.seller_account is distinct from acct then return null; end if;
 if op in ('check','check_bind','check_approve','check_finish','bid') then
   if actor is null or actor=r.seller_id then return null; end if;
   select * into c from soldkicks_winner_qa.consents where seller_account=acct and buyer_id=actor for share;
   if not found or consent is null or c.consent_id is distinct from consent or c.version is distinct from 'winner-charge-v1' or
       c.session_id is distinct from arg->>'sessionId' or c.customer_id is distinct from arg->>'customerId' or
       c.accepted_at is null or coalesce(arg->>'paymentMethodId','') !~ '^pm_[A-Za-z0-9_]{4,120}$' then return null; end if;
   select * into k from soldkicks_winner_qa.card_checks where round_id=rid and buyer_id=actor for update;
   if op='check' and k.id is null then
     if r.state<>'open' or clock_timestamp()<r.starts_at or clock_timestamp()>=r.ends_at or
        amt is null or amt<r.min_cents or amt>1000000 or
        (r.top_bid is not null and not exists(select 1 from soldkicks_winner_qa.bids
         where id=r.top_bid and amt>=amount_cents+r.increment_cents)) then return null; end if;
     insert into soldkicks_winner_qa.card_checks(round_id,buyer_id,consent_id,customer_id,method_id)
       values(rid,actor,consent,c.customer_id,arg->>'paymentMethodId') returning * into k;
   end if;
   if k.id is null or k.consent_id is distinct from consent or k.customer_id is distinct from c.customer_id or
       k.method_id is distinct from arg->>'paymentMethodId' then return null; end if;
   if op='check' then
     return jsonb_build_object('checkId',k.id,'state',k.state,'intentId',k.intent_id);
   elsif op='check_bind' then
     if k.intent_id is not null then return to_jsonb(k.intent_id=intent); end if;
     if intent is null or r.state<>'open' or clock_timestamp()>=r.ends_at then return null; end if;
     update soldkicks_winner_qa.card_checks set intent_id=intent where id=k.id;
     return 'true'::jsonb;
   elsif op='check_approve' then
     if k.intent_id is null or k.intent_id is distinct from intent then return null; end if;
     if k.state='pending' then update soldkicks_winner_qa.card_checks set state='approved' where id=k.id; end if;
     return to_jsonb(k.state in ('pending','approved','passed'));
   elsif op='check_finish' then
     if k.intent_id is null or k.intent_id is distinct from intent then return null; end if;
     if k.state in ('passed','failed') then return to_jsonb(k.state); end if;
     if k.state='approved' then outcome:='passed'; else outcome:='failed'; end if;
     update soldkicks_winner_qa.card_checks set state=outcome where id=k.id;
     return to_jsonb(outcome);
   elsif k.state<>'passed' then return null;
   end if;
 end if;
 if op in ('cleanup_list','cleanup_done') then
   if actor is distinct from r.seller_id or (r.state<>'canceled' and clock_timestamp()<r.ends_at) then return null; end if;
   if op='cleanup_list' then
     return coalesce((select jsonb_agg(jsonb_build_object('checkId',krow.id,'intentId',krow.intent_id,'customerId',krow.customer_id))
       from (select * from soldkicks_winner_qa.card_checks where round_id=rid and intent_id is not null
         and state in ('pending','approved') order by id limit 12) krow),'[]'::jsonb);
   end if;
   update soldkicks_winner_qa.card_checks set state=case when state='approved' then 'passed' else 'failed' end
     where round_id=rid and id=(arg->>'checkId')::uuid and intent_id=intent and state in ('pending','approved');
   return to_jsonb(found);
 end if;
 if op='bid' then
   if actor is null or actor=r.seller_id or bid is null or amt is null then return null; end if;
   select * into b from soldkicks_winner_qa.bids where id=bid;
   if found then
     if b.round_id=rid and b.buyer_id=actor and b.amount_cents=amt then return jsonb_build_object('state','accepted'); end if;
     return null;
   end if;
   if r.state<>'open' or clock_timestamp()<r.starts_at or clock_timestamp()>=r.ends_at or
       amt<r.min_cents or amt>1000000 then return null; end if;
   if r.top_bid is not null and not exists(select 1 from soldkicks_winner_qa.bids
       where id=r.top_bid and amt>=amount_cents+r.increment_cents) then return null; end if;
   insert into soldkicks_winner_qa.bids(id,round_id,buyer_id,amount_cents,customer_id,method_id,consent_id)
     values(bid,rid,actor,amt,c.customer_id,arg->>'paymentMethodId',consent) on conflict do nothing;
   if not found then return null; end if;
   update soldkicks_winner_qa.rounds set top_bid=bid where id=rid;
   return jsonb_build_object('state','accepted');
 elsif op='cancel' then
   if actor is distinct from r.seller_id or r.state<>'open' then return null; end if;
   update soldkicks_winner_qa.rounds set state='canceled' where id=rid;
   return jsonb_build_object('state','canceled');
 elsif op='claim' then
   if actor is distinct from r.seller_id or clock_timestamp()<r.ends_at then return null; end if;
   if r.state='open' then
      if r.top_bid is null then
        update soldkicks_winner_qa.rounds set state='closed' where id=rid;
        return null;
      end if;
      update soldkicks_winner_qa.rounds set state='charging',claim_key=gen_random_uuid() where id=rid returning * into r;
   end if;
   if r.state<>'charging' then return null; end if;
 elsif op='bind' then
   if actor is distinct from r.seller_id or r.state<>'charging' or intent is null or
       r.claim_key is distinct from (arg->>'claimKey')::uuid or r.top_bid is distinct from bid then return null; end if;
   if r.intent_id is not null then return to_jsonb(r.intent_id=intent); end if;
   update soldkicks_winner_qa.rounds set intent_id=intent where id=rid;
   return 'true'::jsonb;
 elsif op in ('event','settle') then
   if r.state not in ('charging','paid','failed') or r.top_bid is distinct from bid or
        r.intent_id is null or r.intent_id is distinct from intent then return null; end if;
   if op='settle' then
     if r.claim_key is distinct from (arg->>'claimKey')::uuid or outcome is null or outcome not in ('paid','failed') then return null; end if;
     if r.state=outcome then return jsonb_build_object('state','duplicate','relistId',r.relist_id); end if;
     if r.state<>'charging' then return null; end if;
     if outcome='failed' then
       insert into soldkicks_winner_qa.rounds(seller_id,seller_account,starts_at,ends_at,min_cents,increment_cents)
         values(r.seller_id,r.seller_account,statement_timestamp(),statement_timestamp()+(r.ends_at-r.starts_at),r.min_cents,r.increment_cents)
         returning id into replacement;
     end if;
     update soldkicks_winner_qa.rounds set state=outcome,relist_id=replacement where id=rid;
     return jsonb_build_object('state',outcome,'relistId',replacement);
   end if;
 else return null;
 end if;
 select * into b from soldkicks_winner_qa.bids where id=r.top_bid;
 return jsonb_build_object('roundId',r.id,'bidId',b.id,'buyerId',b.buyer_id,'amountCents',b.amount_cents,
    'customerId',b.customer_id,'paymentMethodId',b.method_id,'consentId',b.consent_id,
    'claimKey',r.claim_key,'intentId',r.intent_id,'sellerAccountId',r.seller_account);
end $$;
revoke all on function public.soldkicks_winner_charge_qa(text,jsonb) from public,anon,authenticated;
grant execute on function public.soldkicks_winner_charge_qa(text,jsonb) to service_role;
commit;
