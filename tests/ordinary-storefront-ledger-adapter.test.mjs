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
const [seller, buyer, listing, bidId, shippingPin] = [id(1), id(2), id(3), id(4), id(5)];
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
const bid = {id:bidId,listingId:listing,sellerId:seller,buyerId:buyer,amountCents:amount,placedAtMs};
const ownership = {fencing:'exclusive_test_lane',legacySettlement:'absent_and_fenced'};
const consentFacts = {...ownership, context, bid, bidWindow, authorization, shippingPinId:shippingPin};
const award = {lane,listingType:'timed_auction',listingId:listing,winnerBidId:bidId,sellerId:seller,buyerId:buyer,
  amountCents:amount,...bidWindow,finalizedAtMs:closesAtMs,state:'finalized',holdReason:null};
const consent = buildOrdinaryStorefrontConsent(env, context, authorization, bid, bidWindow, now);
const awardFacts = {...ownership, ordinal:1, award, consent, context, resolvedShippingPin:{id:shippingPin,shipping}};

test('storefront adapter records exact locked bid consent and reserves only its canonical first award', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    await db.exec(await candidate('soldkicks-ordinary-auction-consent-and-claims.sql'));
    await db.exec(await candidate('soldkicks-ordinary-auction-winner-attempts.sql'));
    await db.exec('create table public.sneaker_listings(id uuid primary key)');
    await db.exec(await candidate('soldkicks-ordinary-storefront-lane-fence.sql'));
    await db.query('insert into public.sneaker_listings values($1)',[listing]);
    await db.query('insert into ' + schema +
      '.scopes(lane,scope_id,listing_id,seller_id,seller_account,opens_at,closes_at) values($1,$2,$2,$3,$4,$5,$6)',
      [lane, listing, seller, account, new Date(opensAtMs).toISOString(),new Date(closesAtMs).toISOString()]);

    const record = (facts, runtime = env) => db.transaction(tx => recordLockedOrdinaryStorefrontBid(tx, runtime, facts, now));
    const reserve = (facts, runtime = env) => db.transaction(tx => reserveLockedOrdinaryStorefrontWinner(tx, runtime, facts, now));
    assert.equal(await record(consentFacts), false); // JS fence claims are not a durable owner.
    await db.query('insert into ' + schema + ".storefront_lane_owners (listing_id,seller_id,lane) values($1,$2,'ordinary_storefront_sandbox')",
      [listing,seller]); // The separate lane-fence fixture exercises canonical binding.
    assert.equal(await reserve(awardFacts), null); // No private consent to match yet.
    assert.equal(await record({...consentFacts, legacySettlement:'unknown'}), false);
    assert.equal(await record({...consentFacts, bidWindow:{...bidWindow,closesAtMs:closesAtMs-100}}), false);
    assert.equal(await record(consentFacts, {...env,VERCEL_ENV:'production'}), false);
    assert.equal(await record(consentFacts), true);
    assert.equal(await record(consentFacts), true);
    assert.equal(await record({...consentFacts, shippingPinId:id(6)}), false);

    assert.equal(await reserve({...awardFacts, ordinal:2}), null);
    assert.equal(await reserve({...awardFacts, award:{...award,winnerBidId:id(7)}}), null);
    assert.equal(await reserve({...awardFacts, award:{...award,holdReason:'disputed'}}), null);
    assert.equal(await reserve({...awardFacts, resolvedShippingPin:{id:id(6),shipping}}), null);
    assert.equal(await reserve({...awardFacts, resolvedShippingPin:{id:shippingPin,
      shipping:{...shipping,address:{...shipping.address,postal_code:'10001'}}}}), null);
    const reservation = await reserve(awardFacts);
    assert.equal(reservation.state, 'evidence_only');
    assert.equal(reservation.reservationKey, 'sk-ordinary-auction-reservation-v1:ordinary_storefront:' + listing);
    assert.deepEqual(await reserve(awardFacts), reservation);
    assert.equal((await db.query('select fee_cents from ' + schema + '.consents')).rows[0].fee_cents, 140);
    assert.equal((await db.query('select count(*)::int as count from ' + schema + '.winner_attempts')).rows[0].count, 1);
    await db.query('select ' + schema + ".record_winner_hold($1,$2,$3,'disputed')", [lane, listing, reservation.claimId]);
    assert.equal(await reserve(awardFacts), null);

    await db.exec('set role service_role');
    await assert.rejects(reserve(awardFacts), {code:'42501'});
    await db.exec('reset role');
  } finally {
    await db.close();
  }
});
