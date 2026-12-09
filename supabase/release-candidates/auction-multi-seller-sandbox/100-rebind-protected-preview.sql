-- Sandbox release candidate only. Do not move into supabase/migrations.
-- Deploy this commit as a protected preview first. Set the two URL settings
-- in the same transaction to verified generated preview origins.
-- No production release or permanently mutable binding is introduced.
do $rebind$
declare
  prior_url text := current_setting('soldkicks.multi_seller_sandbox_prior_origin', true);
  next_url text := current_setting('soldkicks.multi_seller_sandbox_origin', true);
  current_url text;
  affected integer;
begin
  if current_user <> 'postgres' or
     current_setting('soldkicks.multi_seller_sandbox_install_scope',true)
       is distinct from 'uorfkmptxsgwdkezacyc:multi-seller-preview-rebind-v1' or
     coalesce(prior_url,'') !~ '^https://soldkicks-[a-z0-9]{8,12}-extra-a4a9[.]vercel[.]app$' or
     coalesce(next_url,'') !~ '^https://soldkicks-[a-z0-9]{8,12}-extra-a4a9[.]vercel[.]app$' or
     prior_url = next_url then
    raise exception 'Sandbox owner, install scope, and exact preview origins required';
  end if;

  -- Exclude concurrent round preparation and binding checks. Any failure
  -- rolls back both trigger DDL and the data update before releasing locks.
  lock table soldkicks_auction_multi_test.host_preparations,
             soldkicks_auction_multi_test.due_rounds,
             soldkicks_auction_multi_test.scope in access exclusive mode;
  if (select count(*) from soldkicks_auction_multi_test.scope) <> 1 or
     exists (select 1 from soldkicks_auction_multi_test.scope where
       not singleton or database_ref <> 'uorfkmptxsgwdkezacyc' or
       platform <> 'acct_1UhOA1LgC2aFSiLC' or livemode) or
     exists (select 1 from soldkicks_auction_multi_test.host_preparations
       where state::text not in ('canceled','published')) or
     exists (select 1 from soldkicks_auction_multi_test.due_rounds
       where state::text not in ('paid_terminal','no_bid','zero_capture_terminal','canceled_terminal')) or
     not exists (select 1 from pg_catalog.pg_trigger
       where tgrelid = 'soldkicks_auction_multi_test.scope'::regclass
         and tgname = 'scope_immutable' and tgenabled = 'O' and not tgisinternal
         and tgfoid = 'soldkicks_auction_multi_test.scope_immutable()'::regprocedure) then
    raise exception 'Sandbox identity, closed rehearsal, or immutability guard check failed';
  end if;

  select origin into strict current_url from soldkicks_auction_multi_test.scope where singleton;
  if current_url = next_url then return; end if;
  if current_url is distinct from prior_url then
    raise exception 'Sandbox binding changed since preflight';
  end if;

  alter table soldkicks_auction_multi_test.scope disable trigger scope_immutable;
  update soldkicks_auction_multi_test.scope
    set origin=next_url
    where singleton and not livemode and origin=prior_url
      and database_ref='uorfkmptxsgwdkezacyc' and platform='acct_1UhOA1LgC2aFSiLC';
  get diagnostics affected = row_count;
  alter table soldkicks_auction_multi_test.scope enable trigger scope_immutable;
  if affected <> 1 or not exists (select 1 from pg_catalog.pg_trigger
    where tgrelid='soldkicks_auction_multi_test.scope'::regclass
      and tgname='scope_immutable' and tgenabled='O'
      and tgfoid='soldkicks_auction_multi_test.scope_immutable()'::regprocedure) then
    raise exception 'Rebind or guard restoration was not verified';
  end if;
end
$rebind$;
