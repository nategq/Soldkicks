import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {registerHooks} from 'node:module';
import Stripe from 'stripe';

const hooks = registerHooks({resolve(specifier, context, next) {
  const scoped = /\/(?:ordinary-auction-preflight|ordinary-storefront-winner-contract|ordinary-storefront-ledger-adapter|ordinary-storefront-prepared-intent|ordinary-storefront-preview-attestation)\.ts$/
    .test(context.parentURL ?? '');
  if (scoped && specifier === 'server-only') return {url:'data:text/javascript,export {}',shortCircuit:true};
  const modules = ['./ordinary-auction-preflight','./ordinary-beta-shipping','./ordinary-buy-now-payments',
    './ordinary-buy-now-onboarding','./ordinary-storefront-winner-contract','./ordinary-storefront-preview-attestation'];
  return next(scoped && modules.includes(specifier) ? specifier + '.ts' : specifier, context);
}});
const {recordLockedOrdinaryStorefrontBid,reserveLockedOrdinaryStorefrontWinner}
  = await import('../../src/lib/ordinary-storefront-ledger-adapter.ts');
const {buildOrdinaryStorefrontConsent} = await import('../../src/lib/ordinary-storefront-winner-contract.ts');
const {verifyAndBindOrdinaryStorefrontPreparedIntent,reconcileOrdinaryStorefrontCapturedIntent,applyOrdinaryStorefrontSandboxOrder,confirmOrdinaryStorefrontPreparedSandboxIntent,runScopedOrdinaryStorefrontSandboxOrderWorker} = await import('../../src/lib/ordinary-storefront-prepared-intent.ts');
hooks.deregister();
const {ordinaryTermsVersion} = await import('../../src/lib/ordinary-buy-now-onboarding.ts');
const {expressEnrollmentParams} = await import('../../src/lib/ordinary-buy-now-payments.ts');

const candidate = (name) => readFile(new URL('../../supabase/release-candidates/' + name, import.meta.url), 'utf8');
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
  VERCEL_URL:'soldkicks-fixture-extra-a4a9.vercel.app',VERCEL_PROJECT_ID:'prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx',
  VERCEL_DEPLOYMENT_ID:'dpl_Fixture12345678901234',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY:'rk_test_fixture',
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

export async function runOrdinaryStorefrontLedgerFixture(db,{nativeRaceCheckpoint}={}) {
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
        brand text default 'Nike',model_name text default 'Sandbox Sneaker',us_size numeric default 9,
        size_system text default 'US',photo_urls text[] default array['https://fixture.invalid/pair.jpg'],
        high_bidder_id uuid,high_bid_cents integer,storefront_starts_at timestamptz,ends_at timestamptz,storefront_relisted_from uuid
      );
      create table public.bids (
        id bigint generated always as identity primary key,listing_id uuid not null references public.sneaker_listings,
        bidder_id uuid not null,amount_cents integer not null,created_at timestamptz not null
      );
      create table public.storefront_preview_bid_consents (bid_id bigint primary key references public.bids);
      create table public.storefront_preview_settlements(listing_id uuid not null);
      create table public.orders (
        id uuid primary key default gen_random_uuid(), listing_id uuid not null references public.sneaker_listings(id),
        buyer_id uuid, seller_id uuid, amount_cents integer, fee_cents integer, stripe_account_id text,
        checkout_expires_at timestamptz, status text default 'pending', shipping jsonb, checkout_buyer_name text,
        payment_livemode boolean, is_official boolean, is_dropship boolean, stripe_session_id text unique,
        stripe_payment_intent_id text unique, sneaker_title text, sneaker_size numeric,
        sneaker_size_system text, sneaker_photo text
      );
      create unique index one_fixture_order on public.orders(listing_id)
        where status in ('pending','paid','awaiting_shipment','shipped','delivered');
    `);
    await db.exec(await candidate('soldkicks-ordinary-storefront-lane-fence.sql'));
    await db.exec(await candidate('soldkicks-ordinary-storefront-bid-projection.sql'));
    await db.exec(await candidate('soldkicks-ordinary-storefront-dispatch-evidence.sql'));
    await db.exec(await candidate('soldkicks-ordinary-storefront-intent-binding.sql'));
    await db.exec(await candidate('soldkicks-ordinary-storefront-capture-evidence.sql'));
    await db.exec(`create table ${schema}.storefront_bridge_scope(
      singleton boolean primary key default true, enabled boolean not null, preview_origin text not null,
      project_id text not null, deployment_id text not null, git_sha text not null, protection_evidence text not null,
      verified_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null
    );`);
    const confirmCandidate=await candidate('soldkicks-ordinary-storefront-confirmation-reservation.sql');
    await assert.rejects(db.exec(confirmCandidate), /Sandbox confirmation installation denied/);
    await db.exec('rollback');
    await db.exec(`set soldkicks.ordinary_storefront_confirm_install_scope =
      'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-confirm-v1'`);
    try { await db.exec(confirmCandidate); }
    finally { await db.exec('reset soldkicks.ordinary_storefront_confirm_install_scope'); }
    await db.exec(await candidate('soldkicks-ordinary-storefront-order-outbox.sql'));
    const writerCandidate=await candidate('soldkicks-ordinary-storefront-sandbox-order-writer.sql');
    await assert.rejects(db.exec(writerCandidate),/order writer installation denied/);
    await db.exec('rollback');
    await db.exec(`set soldkicks.ordinary_storefront_order_install_scope =
      'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-order-writer-v1'`);
    try { await db.exec(writerCandidate); }
    finally { await db.exec('reset soldkicks.ordinary_storefront_order_install_scope'); }
    await db.query(`insert into ${schema}.storefront_bridge_scope
      (enabled,preview_origin,project_id,deployment_id,git_sha,protection_evidence,expires_at)
      values(true,$1,$2,$3,$4,'vercel_control_plane_and_signed_out_probe',clock_timestamp()+interval '1 hour')`,
      ['https://'+env.VERCEL_URL,env.VERCEL_PROJECT_ID,env.VERCEL_DEPLOYMENT_ID,env.VERCEL_GIT_COMMIT_SHA]);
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

    await db.query('insert into public.orders(listing_id) values ($1)',[listing]);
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
    await assert.rejects(db.query('truncate ' + schema + '.storefront_dispatch_evidence'),{code:'0A000'}); // The new binding FK also prevents an isolated truncate.
    const win = (await db.query('select winning_bid_id from ' + schema + '.claims')).rows[0].winning_bid_id;
    const base = {listing,claim:reservation.claimId,dispatch,account,win,buyer,shippingPin,amount,fee:140,
      intent:'pi_fixturePrepared',live:false,status:'requires_confirmation',shipTo:JSON.stringify(shipping)};
    const bind = async overrides =>
      (await db.query('select ' + schema + '.bind_storefront_prepared_intent($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) as ok',
        Object.values({...base,...overrides}))).rows[0].ok;
    for (const mismatch of [{listing:id(93)},{claim:id(94)},{dispatch:id(95)},{account:'acct_other'},
      {buyer:id(96)},{win:id(97)},{shippingPin:id(98)},{amount:2000},{fee:139},
      {live:true},{live:null},{status:'succeeded'},{intent:'not_an_intent'}])
      assert.equal(await bind(mismatch),false);
    const workerFacts = {context,authorization,claimId:reservation.claimId,dispatchId:dispatch,winningBidId:win,
      shippingPinId:shippingPin,providerIntentId:base.intent,providerCustomerId:'cus_fixture',providerPaymentMethodId:'pm_fixture'};
    const preparedIntent = {id:base.intent,object:'payment_intent',livemode:false,status:'requires_confirmation',
      amount,amount_received:0,amount_capturable:0,application_fee_amount:140,currency:'usd',capture_method:'automatic',
      customer:'cus_fixture',payment_method:{id:'pm_fixture'},latest_charge:null,transfer_data:null,on_behalf_of:null,shipping:{...shipping,carrier:null,phone:null,tracking_number:null},
      metadata:{sk_lane:'ordinary_storefront_sandbox_v1',sk_listing:listing,sk_claim:reservation.claimId,
        sk_dispatch:dispatch,sk_winning_bid:win,sk_buyer:buyer,sk_ship_pin:shippingPin}};
    let providerReads=0, bindingAttempts=0;
    const worker = (patch={}, runtime=env)=>verifyAndBindOrdinaryStorefrontPreparedIntent(runtime,workerFacts,
      async (intent,opts)=>{
        providerReads++;
        assert.equal(intent,base.intent);
        assert.deepEqual(opts,{stripeAccount:account});
        return {...preparedIntent,...patch};
      },
      async run=>{
        bindingAttempts++;
        return db.transaction(run);
      });
    assert.equal(await worker({}, {...env,VERCEL_ENV:'production'}),false);
    assert.equal(await worker({}, {...env,ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY:'sk_test_notRestricted'}),false);
    assert.equal(providerReads,0);
    for (const mismatch of [{livemode:true},{status:'succeeded'},{latest_charge:'ch_incorrect'},{amount_received:amount},
      {customer:'cus_wrong'},{shipping:{...shipping,address:{...shipping.address,postal_code:'07102'}}},{application_fee_amount:139},
      {metadata:{...preparedIntent.metadata,sk_winning_bid:id(99)}}]) assert.equal(await worker(mismatch),false);
    assert.equal(bindingAttempts,0);
    const first=await worker(), second=await worker();
    assert.deepEqual([first,second],[true,true]);
    assert.equal(bindingAttempts,2);
    assert.deepEqual(await Promise.all([bind(),bind()]),[true,true]);
    assert.equal(await bind({intent:'pi_secondIntent'}),false);
    assert.equal((await db.query('select count(*)::int as n from ' + schema + '.storefront_prepared_intents')).rows[0].n,1);
    await assert.rejects(db.query('truncate ' + schema + '.storefront_prepared_intents, ' + schema + '.storefront_capture_evidence, ' + schema + '.storefront_confirmations, ' + schema + '.storefront_order_outbox, ' + schema + '.storefront_order_write_proofs'),{code:'55000'});
    const confEnv = {...env,SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_CONFIRM:'1'};
    const keyCalls = [];
    const invokeConfirm = (runtime=confEnv,patch={}) =>
      confirmOrdinaryStorefrontPreparedSandboxIntent(runtime,workerFacts,
        async (requested,opts)=>{
          assert.equal(requested,base.intent);
          assert.deepEqual(opts,{stripeAccount:account});
          return {...preparedIntent,...patch};
        },
        async (intent,params,opts)=>{
          assert.equal(intent,base.intent);
          assert.deepEqual(params,{off_session:true});
          assert.equal(opts.stripeAccount,account);
          keyCalls.push(opts.idempotencyKey);
          return {...preparedIntent,status:'succeeded',amount_received:amount,latest_charge:'ch_fixtureCapture'};
        },
        async fn=>db.transaction(fn));
    const rawReserve = async (tx,overrides={}) => (await tx.query(
      'select '+schema+'.reserve_storefront_sandbox_confirmation($1,$2,$3,$4,$5,$6,$7,$8,$9) as key',
      Object.values({listing,claim:reservation.claimId,dispatch,intent:base.intent,account,
        origin:'https://'+env.VERCEL_URL,deployment:env.VERCEL_DEPLOYMENT_ID,sha:env.VERCEL_GIT_COMMIT_SHA,
        shipping:JSON.stringify(shipping),...overrides}))).rows[0].key;
    if(nativeRaceCheckpoint){
      // Deliberately stop before any confirmation reservation or capture.
      return await nativeRaceCheckpoint({
        schema,listing,seller,claimId:reservation.claimId,successorId:id(92),
        reserve:rawReserve,
        async installRelistFence(){
          await db.exec(`set soldkicks.ordinary_storefront_relist_install_scope =
            'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-relist-fence-v1'`);
          try { await db.exec(await candidate('soldkicks-ordinary-storefront-relist-fence.sql')); }
          finally { await db.exec('reset soldkicks.ordinary_storefront_relist_install_scope'); }
        },
      });
    }
    assert.equal(await invokeConfirm(env),null);
    assert.equal(await invokeConfirm({...confEnv,VERCEL_ENV:'production'}),null);
    assert.equal(await invokeConfirm({...confEnv,VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)}),null);
    assert.equal(await invokeConfirm(confEnv,{status:'succeeded'}),null);
    for (const mismatch of [{intent:'pi_notBound'},{dispatch:id(94)},{account:'acct_wrong'},{listing:id(95)},
      {shipping:JSON.stringify({...shipping,address:{...shipping.address,postal_code:'07102'}})}])
      assert.equal(await rawReserve(db,mismatch),null);
    const relistRollback=new Error('restore isolated fixture after preexisting successor test');
    await assert.rejects(db.transaction(async tx=>{
      await tx.query('insert into public.sneaker_listings(id,seller_id,storefront_relisted_from) values($1,$2,$3)',
        [id(92),seller,listing]);
      // Rollout fixture where a legacy successor already committed first:
      // prepare locks the same parent and sees the successor before Stripe.
      assert.equal(await rawReserve(tx),null);
      throw relistRollback;
    }), error=>error===relistRollback);
    const relistSql=await candidate('soldkicks-ordinary-storefront-relist-fence.sql');
    await assert.rejects(db.exec(relistSql),/Sandbox relist fence installation denied/);
    await db.exec('rollback');
    await db.exec(`set soldkicks.ordinary_storefront_relist_install_scope =
      'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-relist-fence-v1'`);
    try { await db.exec(relistSql); }
    finally { await db.exec('reset soldkicks.ordinary_storefront_relist_install_scope'); }
    const relistListing = (source=listing, successor=id(92)) =>
      db.query('insert into public.sneaker_listings(id,seller_id,storefront_relisted_from) values($1,$2,$3)',
        [successor,seller,source]);
    await assert.rejects(relistListing(), /Resolve the original storefront winner payment/);
    await db.query('insert into public.sneaker_listings(id,seller_id,storefront_starts_at,ends_at) values($1,$2,$3,$4)',
      [id(90),seller,new Date(opensAtMs).toISOString(),new Date(closesAtMs).toISOString()]);
    await db.query('insert into '+schema+".storefront_lane_owners(listing_id,seller_id,lane) values($1,$2,'ordinary_storefront_sandbox')",
      [id(90),seller]);
    await relistListing(id(90),id(91)); // Closed ordinary no-bid relist is unchanged.
    const holdRollback=new Error('restore isolated fixture after testing the hold');
    await assert.rejects(db.transaction(async tx=>{
      await tx.query('select '+schema+".record_winner_hold($1,$2,$3,'disputed')", [lane,listing,reservation.claimId]);
      assert.equal(await rawReserve(tx),null);
      throw holdRollback;
    }), error=>error===holdRollback);
    assert.equal(keyCalls.length,0);
    const key='sk-storefront-test-confirm-v1:'+reservation.claimId;
    assert.deepEqual(await Promise.all([invokeConfirm(),invokeConfirm()]),
      ['awaiting_signed_reconciliation','awaiting_signed_reconciliation']);
    assert.deepEqual(keyCalls,[key,key]); // Provider-side idempotency key is identical across attempts.
    assert.equal((await db.query('select count(*)::int as n from '+schema+'.storefront_confirmations')).rows[0].n,1);
    await assert.rejects(relistListing(), /Resolve the original storefront winner payment/);
    const sdk = new Stripe('sk_test_never_called');
    const signSecret = 'whsec_fixture_test';
    const event = {id:'evt_fixtureCapture',object:'event',account,livemode:false,type:'payment_intent.succeeded',
      data:{object:{...preparedIntent,status:'succeeded',amount_received:amount,latest_charge:'ch_fixtureCapture'}}};
    const reconcile = (eventPatch={}, intentPatch={}, signingSecret=signSecret) => {
      const payload = JSON.stringify({...event,...eventPatch,data:{object:{...event.data.object,...intentPatch}}});
      const signature = sdk.webhooks.generateTestHeaderString({payload,secret:signingSecret});
      return reconcileOrdinaryStorefrontCapturedIntent({...env,SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_EVENTS_SECRET:signSecret},
        workerFacts,Buffer.from(payload),signature,sdk.webhooks.constructEvent.bind(sdk.webhooks),
        async callback=>db.transaction(callback));
    };
    const stage = async (eventId=event.id, intent=base.intent, charge='ch_fixtureCapture',claim=reservation.claimId) =>
      (await db.query('select ' + schema + '.stage_storefront_order($1,$2,$3,$4,$5) as slot',
        [claim,listing,eventId,intent,charge])).rows[0].slot;
    const writerEnv = {...env,SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ORDER_WRITER:'1'};
    const writeOrder = (runtime=writerEnv, listingId=listing, claimId=reservation.claimId) =>
      applyOrdinaryStorefrontSandboxOrder(runtime,listingId,claimId,async fn=>db.transaction(fn));
    assert.equal(await stage(),null); // A verified but unconfirmed intent cannot produce an order slot.
    assert.equal(await writeOrder(),null);
    assert.equal(await reconcile({}, {}, 'whsec_wrong_fixture'),null);
    for (const [badEvent,badIntent] of [[{account:'acct_other'},{}],[{livemode:true},{}],
      [{type:'payment_intent.processing'},{}],[{},{amount_received:1}],[{},{application_fee_amount:139}],
      [{},{id:'pi_otherIntent'}],[{},{latest_charge:null}],[{},{metadata:{...preparedIntent.metadata,sk_ship_pin:id(99)}}]])
      assert.equal(await reconcile(badEvent,badIntent),null);
    assert.equal((await db.query('select count(*)::int as n from ' + schema + '.storefront_capture_evidence')).rows[0].n,0);
    assert.deepEqual((await Promise.all([reconcile(),reconcile()])).sort(),['recorded','replay']);
    assert.equal(await reconcile({id:'evt_secondEvent'}),null);
    assert.equal(await reconcile({}, {latest_charge:'ch_differentCharge'}),null);
    assert.equal((await db.query('select count(*)::int as n from ' + schema + '.storefront_capture_evidence')).rows[0].n,1);
    assert.equal(await rawReserve(db),null); // Capture retires confirmation reservation.
    assert.equal(await invokeConfirm(),null);
    assert.deepEqual(keyCalls,[key,key]);
    const slot = await stage();
    assert.match(slot,/^[a-f0-9-]{36}$/);
    assert.equal(await stage(event.id,base.intent,'ch_otherCapture'),null);
    assert.equal(await stage(event.id,'pi_otherIntent'),null);
    assert.equal(await stage('evt_otherCapture'),null);
    assert.equal(await stage(event.id,base.intent,'ch_fixtureCapture',id(98)),null);
    assert.equal(await stage(),slot);
    assert.deepEqual((await db.query('select claim_id,listing_id,order_id from ' + schema + '.storefront_order_outbox')).rows,
      [{claim_id:reservation.claimId,listing_id:listing,order_id:slot}]);
    assert.equal((await db.query('select count(*)::int as n from public.orders')).rows[0].n,0);
    await assert.rejects(db.query('truncate ' + schema + '.storefront_order_outbox, ' + schema + '.storefront_order_write_proofs'),{code:'55000'});
    assert.equal(await writeOrder(env),null);
    assert.equal(await writeOrder({...writerEnv,VERCEL_ENV:'production'}),null);
    assert.equal(await writeOrder({...writerEnv,VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)}),null);
    await db.query(`update ${schema}.storefront_bridge_scope set enabled=false`);
    assert.equal(await writeOrder(),null);
    await db.query(`update ${schema}.storefront_bridge_scope set enabled=true`);
    assert.equal(await writeOrder(writerEnv,listing,id(99)),null);
    await db.query('insert into public.orders(listing_id) values($1)',[listing]);
    assert.equal(await writeOrder(),null); // Existing legacy order is never adopted.
    await db.query('delete from public.orders');
    await db.query('update public.sneaker_listings set moderated_at=clock_timestamp() where id=$1',[listing]);
    assert.equal(await writeOrder(),null);
    await db.query('update public.sneaker_listings set moderated_at=null where id=$1',[listing]);
    await db.exec(`create function public.fixture_fail_order_creation() returns trigger language plpgsql as $$
      begin raise exception 'fixture order creation blocked'; end $$;
      create trigger fixture_fail_order_creation after insert on public.orders
        for each row execute function public.fixture_fail_order_creation();`);
    await assert.rejects(writeOrder(), /fixture order creation blocked/);
    assert.equal((await db.query('select count(*)::int as n from public.orders')).rows[0].n,0);
    await db.exec('drop trigger fixture_fail_order_creation on public.orders');
    // Same immutable storefront-state guard as checked-in migration
    // 20261204200500_admin_listing_controls.sql, normal no-mutation branch.
    await db.exec(`create function public.fixture_guard_timed_listing() returns trigger language plpgsql as $$
      begin
        if (to_jsonb(new)-'high_bidder_id'-'high_bid_cents') is distinct from
           (to_jsonb(old)-'high_bidder_id'-'high_bid_cents') then
          raise exception 'A published storefront bid is locked. Relist it after it closes.';
        end if;
        return new;
      end $$;
      create trigger fixture_guard_timed_listing before update on public.sneaker_listings
      for each row when(old.storefront_starts_at is not null)
      execute function public.fixture_guard_timed_listing();`);
    await assert.rejects(db.query("update public.sneaker_listings set status='sold' where id=$1",[listing]),
      /A published storefront bid is locked/);
    const beforeListing=(await db.query('select to_jsonb(l) as row from public.sneaker_listings l where id=$1',[listing])).rows[0].row;
    // Shape mirrors the checked-in Sandbox RLS state. The trial roles exist
    // only in this disposable database and have neither LOGIN nor memberships.
    await db.exec(`alter table public.orders enable row level security;
      alter table public.sneaker_listings enable row level security;
      alter table public.bids enable row level security;
      alter table public.storefront_preview_settlements enable row level security;
      alter table public.storefront_preview_bid_consents enable row level security;
      alter table ${schema}.storefront_bridge_scope enable row level security;
      create policy fixture_public_browsing on public.sneaker_listings for select to public using (true);`);
    await db.query('insert into public.sneaker_listings(id,seller_id,is_official) values($1,$2,true)', [id(99),seller]);
    const workerRoleSql=await candidate('soldkicks-ordinary-storefront-order-worker-role.sql');
    await assert.rejects(db.exec(workerRoleSql),/Sandbox order worker installation denied/);
    await db.exec('rollback');
    await db.exec(`set soldkicks.ordinary_storefront_order_worker_install_scope =
      'uorfkmptxsgwdkezacyc:stripe-test:one-storefront-order-worker-v1'`);
    try { await db.exec(workerRoleSql); }
    finally { await db.exec('reset soldkicks.ordinary_storefront_order_worker_install_scope'); }
    const baseWorkerArgs=['https://'+writerEnv.VERCEL_URL,writerEnv.VERCEL_DEPLOYMENT_ID,writerEnv.VERCEL_GIT_COMMIT_SHA];
    const runWorker = (runtime=writerEnv) =>
      runScopedOrdinaryStorefrontSandboxOrderWorker(runtime,async fn=>db.transaction(fn));
    const roles = (await db.query(`select rolname,rolcanlogin,rolbypassrls,rolsuper from pg_roles
      where rolname in ('sk_sb_storefront_order_exec','sk_sb_storefront_order_worker') order by rolname`)).rows;
    assert.equal(roles.length,2);
    for (const role of roles) {
      assert.equal(role.rolcanlogin,false); assert.equal(role.rolbypassrls,false); assert.equal(role.rolsuper,false);
    }
    await db.exec('set role sk_sb_storefront_order_worker');
    assert.equal(await runWorker(),null); // Installed closed.
    await assert.rejects(writeOrder(),{code:'42501'}); // Can only call the wrapper.
    await assert.rejects(db.query('select * from public.orders'),{code:'42501'});
    await assert.rejects(db.query('select * from '+schema+'.storefront_order_outbox'),{code:'42501'});
    await assert.rejects(db.query('select * from '+schema+'.storefront_order_worker_scope'),{code:'42501'});
    await assert.rejects(rawReserve(db),{code:'42501'});
    await db.exec('reset role');
    const guardSql=await candidate('soldkicks-ordinary-storefront-guarded-order-mount.sql');
    await assert.rejects(db.exec(guardSql),/Sandbox guarded order installation denied/);
    await db.exec('rollback');
    await db.exec(`set soldkicks.ordinary_storefront_guard_install_scope =
      'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-guarded-order-v1'`);
    try { await db.exec(guardSql); }
    finally { await db.exec('reset soldkicks.ordinary_storefront_guard_install_scope'); }
    await assert.rejects(db.query('insert into public.orders(listing_id) values($1)',[listing]),
      /owned by the ordinary Sandbox lane/);
    await assert.rejects(db.query('insert into public.storefront_preview_settlements(listing_id) values($1)',[listing]),
      /owned by the ordinary Sandbox lane/);
    await db.query(`insert into ${schema}.storefront_order_worker_scope(
      claim_id,preview_origin,deployment_id,git_sha,begins_at,expires_at) values($1,$2,$3,$4,
      clock_timestamp(),clock_timestamp()+interval '55 minutes')`,[reservation.claimId,...baseWorkerArgs]);
    await assert.rejects(writeOrder(), /owned by the ordinary Sandbox lane/); // No owner shortcut.
    await db.exec('set role sk_sb_storefront_order_exec');
    assert.deepEqual((await db.query('select id from public.sneaker_listings')).rows,[{id:listing}]);
    await db.exec('reset role');
    await db.exec('set role sk_sb_storefront_order_worker');
    assert.equal(await runWorker({...writerEnv,VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)}),null);
    assert.equal(await runWorker({...writerEnv,VERCEL_ENV:'production'}),null);
    assert.deepEqual(await Promise.all([runWorker(),runWorker()]),[slot,slot]);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from '+schema+'.storefront_order_write_proofs')).rows[0].n,1);
    assert.equal((await db.query('select issuer from '+schema+'.storefront_order_write_proofs')).rows[0].issuer,'sk_sb_storefront_order_exec');
    const staleRollback=new Error('restore fixture after stale-capability check');
    await assert.rejects(db.transaction(async tx=>{
      const saved=(await tx.query('select to_jsonb(o) as row from public.orders o where id=$1',[slot])).rows[0].row;
      await tx.query('delete from public.orders where id=$1',[slot]);
      await tx.exec('savepoint stale_proof');
      await assert.rejects(tx.query('insert into public.orders select * from jsonb_populate_record(null::public.orders,$1)',
        [JSON.stringify(saved)]),/owned by the ordinary Sandbox lane/);
      await tx.exec('rollback to savepoint stale_proof');
      throw staleRollback;
    }),error=>error===staleRollback);

    await assert.rejects(relistListing(), /Resolve the original storefront winner payment/);
    assert.deepEqual((await db.query(`select id,buyer_id,seller_id,stripe_account_id,stripe_payment_intent_id,amount_cents,
      fee_cents,payment_livemode,is_official,is_dropship,shipping,status from public.orders`)).rows,
        [{id:slot,buyer_id:buyer,seller_id:seller,stripe_account_id:account,stripe_payment_intent_id:base.intent,
          amount_cents:amount,fee_cents:140,payment_livemode:false,is_official:false,is_dropship:false,shipping,status:'awaiting_shipment'}]);
    assert.deepEqual((await db.query('select to_jsonb(l) as row from public.sneaker_listings l where id=$1',[listing])).rows[0].row,beforeListing);
    assert.equal(beforeListing.status,'active');
    assert.ok(Date.parse(beforeListing.ends_at)<Date.now());
    assert.equal((await db.query('select status from public.sneaker_listings where id=$1',[id(99)])).rows[0].status,'active');
    await db.query('select ' + schema + ".record_winner_hold($1,$2,$3,'disputed')", [lane, listing, reservation.claimId]);
    assert.equal(await reconcile(),'recorded_for_review');
    assert.equal(await writeOrder(),null);
    assert.equal(await stage(),null);
    assert.equal(await bind(),false);
    assert.equal(await reserve(awardFacts), null);
    assert.equal(await prepare(), null);
    assert.equal((await db.query('select count(*)::int as n from ' + schema + '.storefront_dispatch_evidence')).rows[0].n,1);

    await db.exec('set role service_role');
    await assert.rejects(prepare(), {code:'42501'});
    await assert.rejects(bind(), {code:'42501'});
    await assert.rejects(reconcile(), {code:'42501'});
    await assert.rejects(stage(), {code:'42501'});
    await assert.rejects(writeOrder(), {code:'42501'});
    await assert.rejects(rawReserve(db), {code:'42501'});
    await assert.rejects(runWorker(), {code:'42501'});
    await assert.rejects(reserve(awardFacts), {code:'42501'});
    await db.exec('reset role');
  } finally {
    await db.close();
  }
}
