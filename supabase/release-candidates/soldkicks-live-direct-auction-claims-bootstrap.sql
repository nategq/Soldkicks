-- DORMANT candidate. Not an automatic migration, deployment, or authorization.
-- Install only under deliberately reviewed release gates and a trusted target
-- check. No code/route, worker, provider, buyer, bidder, order or listing write.
begin;
do $bootstrap$
begin
 if current_setting('soldkicks.auction_claims_install_scope',true)
      is distinct from 'aloahvgxogdhyflipppr:canonical-claims-only-v1'
   then raise exception 'No reviewed canonical SoldKicks claims installation scope'; end if;
 if to_regnamespace('soldkicks_auction_preview') is not null
    or to_regnamespace('soldkicks_winner_qa') is not null
    or to_regnamespace('soldkicks_auction_direct') is not null
   then raise exception 'Sandbox or existing auction namespace detected'; end if;
 if not exists(select 1 from public.soldkicks_live_direct_seller_pilot p
   join public.marketplace_profiles s on s.id=p.profile_id and s.stripe_account_id is null
   where p.stripe_account_id='acct_1Uk6uMQ6vSdwFPCm'
     and p.consent_version='soldkicks-live-direct-onboarding-v1' and p.consent_at is not null
     and not exists(select 1 from public.sneaker_listings l where l.seller_id=p.profile_id and l.is_official is true))
   then raise exception 'Missing exact separately approved SoldKicks seller pilot'; end if;
end;
$bootstrap$;
create schema soldkicks_auction_direct;
revoke all on schema soldkicks_auction_direct from public,anon,authenticated,service_role;

create table soldkicks_auction_direct.claims(
 round_id uuid primary key,
 bid_id uuid not null unique,
 claim_key uuid not null unique,
 consent_id uuid not null,
 buyer_id uuid not null references public.marketplace_profiles(id),
 seller_id uuid not null references public.marketplace_profiles(id),
 seller_account text not null check(seller_account='acct_1Uk6uMQ6vSdwFPCm'),
 amount_cents int not null check(amount_cents between 50 and 1000000),
 fee_cents int generated always as ((amount_cents*7+50)/100) stored,
 stripe_intent text unique check(stripe_intent ~ '^pi_[A-Za-z0-9]{4,120}$'),
 state text not null default 'reserved' check(state in ('reserved','charging')),
 created_at timestamptz not null default clock_timestamp() check(isfinite(created_at)),
 bound_at timestamptz check(isfinite(bound_at) and bound_at>=created_at),
 check(buyer_id<>seller_id),
 check((state='reserved' and stripe_intent is null and bound_at is null)
    or (state='charging' and stripe_intent is not null and bound_at is not null))
);
alter table soldkicks_auction_direct.claims enable row level security;
revoke all on soldkicks_auction_direct.claims from public,anon,authenticated,service_role;

-- Claim remains frozen even after terminal reconciliation. The distinct
-- terminal ledger owns paid/zero-capture disposition and event replay; never
-- re-use this row for another bid, price, buyer, consent, or seller account.
create function soldkicks_auction_direct.fence_canonical_claim()
returns trigger language plpgsql security definer set search_path='' as $fence$
begin
 if tg_op='DELETE' then raise exception 'Winner claim must be retained'; end if;
 if tg_op='INSERT' then
   if new.state<>'reserved' or new.stripe_intent is not null or new.bound_at is not null
     or not exists(select 1 from public.soldkicks_live_direct_seller_pilot p
       join public.marketplace_profiles s on s.id=p.profile_id and s.stripe_account_id is null
       where p.profile_id=new.seller_id and p.stripe_account_id=new.seller_account
         and p.consent_version='soldkicks-live-direct-onboarding-v1' and p.consent_at is not null
         and not exists(select 1 from public.sneaker_listings l where l.seller_id=p.profile_id and l.is_official is true))
     then raise exception 'Unqualified canonical winner claim'; end if;
   return new;
 end if;

 if row(new.round_id,new.bid_id,new.claim_key,new.consent_id,new.buyer_id,new.seller_id,
         new.seller_account,new.amount_cents,new.created_at)
   is distinct from row(old.round_id,old.bid_id,old.claim_key,old.consent_id,old.buyer_id,old.seller_id,
         old.seller_account,old.amount_cents,old.created_at)
   or old.state<>'reserved' or new.state<>'charging'
   or old.stripe_intent is not null or new.stripe_intent is null or new.bound_at is not null
   then raise exception 'Winner claim is immutable'; end if;
 new.bound_at:=clock_timestamp();
 return new;
end;
$fence$;
revoke all on function soldkicks_auction_direct.fence_canonical_claim()
 from public,anon,authenticated,service_role;
create trigger soldkicks_auction_canonical_claim_fence before insert or update or delete on soldkicks_auction_direct.claims
 for each row execute function soldkicks_auction_direct.fence_canonical_claim();
commit;
