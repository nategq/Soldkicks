import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const hooks = registerHooks({resolve(specifier, context, next) {
  const scoped = /\/(?:ordinary-auction-preflight|ordinary-storefront-winner-contract|ordinary-storefront-ledger-adapter)\.ts$/
    .test(context.parentURL ?? '');
  if (scoped && specifier === 'server-only') return {url:'data:text/javascript,export {}',shortCircuit:true};
  const modules = ['./ordinary-auction-preflight','./ordinary-beta-shipping','./ordinary-buy-now-payments',
    './ordinary-buy-now-onboarding','./ordinary-storefront-winner-contract'];
  return next(scoped && modules.includes(specifier) ? specifier + '.ts' : specifier, context);
}});
const {recordLockedOrdinaryStorefrontBid,reserveLockedOrdinaryStorefrontWinner}
  = await import('../src/lib/ordinary-storefront-ledger-adapter.ts');
const {buildOrdinaryStorefrontConsent} = await import('../src/lib/ordinary-storefront-winner-contract.ts');
hooks.deregister();
const {ordinaryTermsVersion} = await import('../src/lib/ordinary-buy-now-onboarding.ts');
const {expressEnrollmentParams} = await import('../src/lib/ordinary-buy-now-payments.ts');

const candidate = (name) => readFile(new URL('../supabase/release-candidates/' + name, import.meta.url), 'utf8');
const schema = 'soldkicks_ordinary_auction_review';
const lane = 'ordinary_storefront';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [seller, buyer, listing, shippingPin] = [id(1), id(2), id(3), id(5)];
const [otherBidId, canonicalBidId] = ['9007199254740992','9007199254740993'];
const account = 'acct_fixture';
const amount = 1999;
const enrollment = expressEnrollmentParams(seller, 'fixture@example.test');
const now = Date.parse('2026-01-01T00:00:12Z');
const opensAtMs = now - 10000;
const closesAtMs = now - 1000;
const bidWindow = {opensAtMs, closesAtMs};
const placedAtMs = opensAtMs + 500;
const env = {
  VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-auction-review',ORDINARY_AUCTION_PREFLIGHT:'1',
  STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  VERCEL_URL:'soldkicks-fixture-extra-a4a9.vercel.app',ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY:'rk_test_fixture',
};
const context = {
  lane, listingType:'timed_auction', roundId:null, listingId:listing, sellerId:seller, buyerId:buyer,
  platformAccountId:'acct_1UhOA1LgC2aFSiLC', expectedBidCents:amount,
  binding:{user_id:seller,stripe_account_id:account,ready:true,livemode:false,terms_version:ordinaryTermsVersion},
  sellerAccount:{id:account,object:'v2.core.account',livemode:false,dashboard:'express',
    applied_configurations:['merchant'],identity:{country:'us'},defaults:enrollment.defaults,metadata:enrollment.metadata,
    requirements:{entries:[]},configuration:{merchant:{capabilities:{card_payments:{status:'active'},
      stripe_balance:{payouts:{status:'active'}}}}}},
};
const shipping = {name:'Fixture buyer',address:{line1:'1 Fixture Lane',city:'Newark',state:'NJ',postal_code:'07101',country:'US'}};
const authorization = {consent:true,bidCents:amount,shipTo:shipping};
const bid = {canonicalBidId,listingId:listing,sellerId:seller,buyerId:buyer,amountCents:amount,placedAtMs};
const ownership = {fencing:'exclusive_test_lane',legacySettlement:'absent_and_fenced'};
const consentFacts = {...ownership, context, bid, bidWindow, authorization, shippingPinId:shippingPin};
const award = {lane,listingType:'timed_auction',listingId:listing,canonicalWinnerBidId:canonicalBidId,sellerId:seller,buyerId:buyer,
  amountCents:amount,...bidWindow,finalizedAtMs:closesAtMs,state:'finalized',holdReason:null};

test('storefront adapter reserves only its canonical first award, with payment-disconnected preparation', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    await db.exec(await candidate('soldkicks-ordinary-auction-consent-and-claims.sql'));
    await db.exec(await candidate('soldkicks-ordinary-auction-winner-attempts.sql'));

    await db.exec(`
      create table public.sneaker_listings (
        id uuid primary key,seller_id uuid not null,status text not null default 'active',
        listing_type text not null default 'timed_auction',is_official boolean not null default false,
        is_dropship boolean not null default false,ordinary_buy_now boolean not null default false,
        stream_id uuid,listing_group_id uuid,moderated_at timestamptz,
        high_bidder_id uuid,high_bid_cents integer,storefront_starts_at timestamptz,ends_at timestamptz,storefront_relisted_from uuid
      );
      create table public.bids (
        id bigint generated always as identity primary key,listing_id uuid not null references public.sneaker_listings,
        bidder_id uuid not null,amount_cents integer not null,created_at timestamptz not null
      );
      create table public.storefront_preview_bid_consents (bid_id bigint primary key references public.bids);
      create table public.storefront_preview_settlements(listing_id uuid not null);
      create table public.orders(listing_id uuid not null);
    `);
    await db.exec(await candidate('soldkicks-ordinary-storefront-lane-fence.sql'));
    await db.exec(await candidate('soldkicks-ordinary-storefront-bid-projection.sql'));
    await db.exec(await candidate('soldkicks-ordinary-storefront-dispatch-evidence.sql'));
    await db.query('insert into public.sneaker_listings(id,seller_id,high_bidder_id,high_bid_cents,storefront_starts_at,ends_at) values($1,$2,$3,$4,$5,$6)',
      [listing,seller,buyer,amount,new Date(opensAtMs).toISOString(),new Date(closesAtMs).toISOString()]);
    await db.query('insert into ' + schema +
      '.scopes(lane,scope_id,listing_id,seller_id,seller_account,opens_at,closes_at) values($1,$2,$2,$3,$4,$5,$6)',
      [lane, listing, seller, account, new Date(opensAtMs).toISOString(),new Date(closesAtMs).toISOString()]);

    const record = (facts, runtime = env) => db.transaction(tx => recordLockedOrdinaryStorefrontBid(tx, runtime, facts, now));
    const reserve = (facts, runtime = env) => db.transaction(tx => reserveLockedOrdinaryStorefrontWinner(tx, runtime, facts, now));
    assert.equal(await record(consentFacts), false); // JS fence claims are not a durable owner.
    await db.query('insert into ' + schema + ".storefront_lane_owners (listing_id,seller_id,lane) values($1,$2,'ordinary_storefront_sandbox')",
      [listing,seller]); // The separate lane-fence fixture exercises canonical binding.

    assert.equal(await record(consentFacts), false); // No canonical bid projection.
    for (const canonical of [canonicalBidId, otherBidId]) {
      await db.query('insert into public.bids(id,listing_id,bidder_id,amount_cents,created_at) overriding system value values($1,$2,$3,$4,$5)',
        [canonical,listing,buyer,amount,new Date(placedAtMs).toISOString()]);
    }
    assert.equal(await record(consentFacts), false); // A canonical bid alone is not a projection.
    async function projectWithConsent(canonical) {
      const projection = await db.query('select '+schema+'.project_storefront_bid($1,$2,$3,$4,false) as value',
        [listing,canonical,buyer,amount]);
      const evidence = projection.rows[0].value;
      assert.match(evidence,/^[0-9a-f-]{36}$/);
      return buildOrdinaryStorefrontConsent(env, context, authorization, {...bid,id:evidence}, bidWindow, now);
    }
    const consent = await projectWithConsent(canonicalBidId);
    const otherConsent = await projectWithConsent(otherBidId);
    const awardFacts = {...ownership, ordinal:1, award, consent, context, resolvedShippingPin:{id:shippingPin,shipping}};
    assert.equal(await reserve(awardFacts), null); // No private consent to match yet.
    assert.equal(await record({...consentFacts, legacySettlement:'unknown'}), false);
    assert.equal(await record({...consentFacts, bidWindow:{...bidWindow,closesAtMs:closesAtMs-100}}), false);
    assert.equal(await record(consentFacts, {...env,VERCEL_ENV:'production'}), false);

    assert.equal(await record({...consentFacts,bid:{...bid,canonicalBidId:Number(canonicalBidId)}}), false);
    assert.equal(await record({...consentFacts,bid:{...bid,canonicalBidId:'9223372036854775808'}}), false);
    assert.equal(await record({...consentFacts,bid:{...bid,id:id(99)}}), true); // Ignore caller-supplied UUID.
    assert.equal(await record(consentFacts), true);
    assert.equal(await record({...consentFacts,bid:{...bid,canonicalBidId:otherBidId}}), true);
    assert.equal(await record({...consentFacts, shippingPinId:id(6)}), false);

    assert.equal(await reserve({...awardFacts, ordinal:2}), null);

    assert.equal(await reserve({...awardFacts, award:{...award,canonicalWinnerBidId:'1',winnerBidId:consent.bidId}}), null);
    assert.equal(await reserve({...awardFacts, consent:otherConsent,
      award:{...award,canonicalWinnerBidId:otherBidId}}), null); // An older same-bidder same-amount ID cannot win.
    assert.equal(await reserve({...awardFacts, consent:otherConsent}), null);
    assert.equal(await reserve({...awardFacts, award:{...award,holdReason:'disputed'}}), null);
    assert.equal(await reserve({...awardFacts, resolvedShippingPin:{id:id(6),shipping}}), null);
    assert.equal(await reserve({...awardFacts, resolvedShippingPin:{id:shippingPin,
      shipping:{...shipping,address:{...shipping.address,postal_code:'10001'}}}}), null);
    const reservation = await reserve({...awardFacts,award:{...award,winnerBidId:id(99)}});
    assert.equal(reservation.state, 'evidence_only');
    assert.equal(reservation.reservationKey, 'sk-ordinary-auction-reservation-v1:ordinary_storefront:' + listing);
    assert.deepEqual(await reserve(awardFacts), reservation);
    assert.equal((await db.query('select fee_cents from ' + schema + '.consents')).rows[0].fee_cents, 140);
    assert.equal((await db.query('select count(*)::int as count from ' + schema + '.winner_attempts')).rows[0].count, 1);
    const prepare = async (listingId = listing, claim = reservation.claimId, hold = null) =>
      (await db.query('select ' + schema + '.prepare_storefront_dispatch_evidence($1,$2,$3) as evidence',
        [listingId,claim,hold])).rows[0].evidence;
    assert.equal(await prepare(id(91)),null);
    assert.equal(await prepare(listing,id(92)),null);
    assert.equal(await prepare(listing,reservation.claimId,'provider_review'),null);

    await db.query('insert into public.orders values ($1)',[listing]);
    assert.equal(await prepare(),null); // Legacy checkout history is never silently adopted.
    await db.query('delete from public.orders');
    await db.query('insert into public.storefront_preview_settlements values ($1)',[listing]);
    assert.equal(await prepare(),null);
    await db.query('delete from public.storefront_preview_settlements');

    // Same buyer/amount promoted to a different exact canonical bid must
    // never inherit the original claim's reservation.
    const laterBid = '9007199254740994';
    await db.query('insert into public.bids(id,listing_id,bidder_id,amount_cents,created_at) overriding system value values($1,$2,$3,$4,$5)',
      [laterBid,listing,buyer,amount,new Date(placedAtMs).toISOString()]);
    assert.equal(await prepare(),null);
    await db.query('delete from public.bids where id=$1',[laterBid]);

    const [dispatch,retry] = await Promise.all([prepare(),prepare()]);
    assert.match(dispatch,/^[a-f0-9-]{36}$/);
    assert.equal(retry,dispatch);
    const log = await db.query('select claim_id,canonical_bid_id::text as accepted, evidence_id from ' + schema + '.storefront_dispatch_evidence');
    assert.deepEqual(log.rows,[{claim_id:reservation.claimId,accepted:canonicalBidId,evidence_id:dispatch}]);
    await assert.rejects(db.query('truncate ' + schema + '.storefront_dispatch_evidence'),{code:'55000'});
    await db.query('select ' + schema + ".record_winner_hold($1,$2,$3,'disputed')", [lane, listing, reservation.claimId]);
    assert.equal(await reserve(awardFacts), null);
    assert.equal(await prepare(), null);
    assert.equal((await db.query('select count(*)::int as n from ' + schema + '.storefront_dispatch_evidence')).rows[0].n,1);

    await db.exec('set role service_role');
    await assert.rejects(prepare(), {code:'42501'});
    await assert.rejects(reserve(awardFacts), {code:'42501'});
    await db.exec('reset role');
  } finally {
    await db.close();
  }
});
