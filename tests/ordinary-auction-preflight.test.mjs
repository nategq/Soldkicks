import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const hook=registerHooks({resolve(specifier,context,next){
  if(specifier==='server-only'&&context.parentURL?.endsWith('/ordinary-storefront-winner-contract.ts'))
    return {url:'data:text/javascript,export {}',shortCircuit:true};
  const modules=['./ordinary-auction-preflight','./ordinary-beta-shipping','./ordinary-buy-now-payments','./ordinary-buy-now-onboarding'];
  return next((/\/(?:ordinary-auction-preflight|ordinary-storefront-winner-contract)\.ts$/.test(context.parentURL??''))&&modules.includes(specifier)
    ?specifier+'.ts':specifier,context);
}});
const {ordinaryAuctionReviewBranch,ordinaryAuctionPreflightEnabled,ordinaryAuctionPreflight,ordinaryAuctionReadbackMatches}
  =await import('../src/lib/ordinary-auction-preflight.ts');
const {buildOrdinaryStorefrontConsent,buildOrdinaryStorefrontWinnerRequest}
  =await import('../src/lib/ordinary-storefront-winner-contract.ts');
hook.deregister();
const {ordinaryTermsVersion}=await import('../src/lib/ordinary-buy-now-onboarding.ts');
const {expressEnrollmentParams}=await import('../src/lib/ordinary-buy-now-payments.ts');

const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:ordinaryAuctionReviewBranch,ORDINARY_AUCTION_PREFLIGHT:'1',
  STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  VERCEL_URL:'soldkicks-fixture-extra-a4a9.vercel.app',ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY:'rk_test_fixture'};
const sellerId='10000000-0000-4000-8000-000000000001';
const buyerId='10000000-0000-4000-8000-000000000002';
const listingId='10000000-0000-4000-8000-000000000003';
const roundId='10000000-0000-4000-8000-000000000004';
const sellerAccountId='acct_fixture';
const enrollment=expressEnrollmentParams(sellerId,'seller@example.test');
const sellerAccount={id:sellerAccountId,object:'v2.core.account',livemode:false,dashboard:'express',
  applied_configurations:['merchant'],identity:{country:'us'},defaults:enrollment.defaults,metadata:enrollment.metadata,
  requirements:{entries:[]},configuration:{merchant:{capabilities:{card_payments:{status:'active'},
    stripe_balance:{payouts:{status:'active'}}}}}};
const binding={user_id:sellerId,stripe_account_id:sellerAccountId,ready:true,livemode:false,terms_version:ordinaryTermsVersion};
const storefront={lane:'ordinary_storefront',listingType:'timed_auction',roundId:null,
  sellerId,buyerId,listingId,sellerAccount,binding,platformAccountId:'acct_1UhOA1LgC2aFSiLC',expectedBidCents:12345};
const live={...storefront,lane:'ordinary_live_room',listingType:'live_auction',roundId};
const shipTo={name:'Fixture buyer',address:{line1:'1 Fixture Lane',city:'Newark',state:'nj',postal_code:'07101',country:'US'}};
const input={consent:true,bidCents:12345,shipTo};

test('auction preflight is off unless it is the isolated review branch and test project',()=>{
  assert.equal(ordinaryAuctionPreflightEnabled(env),true);
  for(const change of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{ORDINARY_AUCTION_PREFLIGHT:undefined},
    {STRIPE_MODE:'live'},{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
    {VERCEL_URL:'soldkicks.com'},{ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY:'rk_live_fixture'}])
    assert.equal(ordinaryAuctionPreflight({...env,...change},storefront,input),null);
});
test('one Express enrollment can preflight both ordinary modes with the same 7% rounded fee',()=>{
  for(const context of [storefront,live]){
    const result=ordinaryAuctionPreflight(env,context,input);
    assert.equal(result.lane,context.lane);
    assert.equal(result.roundId,context.roundId);
    assert.equal(result.shipTo.address.state,'NJ');
    assert.equal(result.sellerAccountId,sellerAccountId);
    assert.equal(result.applicationFeeCents,864);
  }
});
test('both ordinary paths reject NY, NY ZIPs disguised with an allowed state, and non-US addresses',()=>{
  for(const context of [storefront,live])
    for(const address of [{state:'NY'},{postal_code:'10001-0001'},{postal_code:'00501'},
      {postal_code:'06390'},{country:'CA'}])
      assert.equal(ordinaryAuctionPreflight(env,context,{...input,shipTo:{...shipTo,address:{...shipTo.address,...address}}}),null);
});
test('ordinary auction protocol cannot reuse stale terms or adopt an Official, legacy, or mismatched context',()=>{
  for(const change of [{lane:'official'},{lane:'legacy'},{lane:'ordinary_live_room'}, {roundId},
    {buyerId:sellerId},{expectedBidCents:12346},{binding:{...binding,ready:false}},
    {binding:{...binding,terms_version:'old'}},{binding:{...binding,stripe_account_id:'acct_other'}},
    {sellerAccount:{...sellerAccount,livemode:true}},{sellerAccount:{...sellerAccount,dashboard:'full'}},
    {sellerAccount:{...sellerAccount,metadata:{...sellerAccount.metadata,soldkicks_seller_id:buyerId}}}])
    assert.equal(ordinaryAuctionPreflight(env,{...storefront,...change},input),null);
  assert.equal(ordinaryAuctionPreflight(env,{...live,roundId:null},input),null);
  assert.equal(ordinaryAuctionPreflight(env,storefront,{...input,consent:false}),null);
});
test('settlement economics only match the pinned address, account, currency, mode, amount and 7% fee',()=>{
  const pinned=ordinaryAuctionPreflight(env,live,input);
  const readback={accountId:sellerAccountId,livemode:false,amountCents:12345,applicationFeeCents:864,currency:'usd',shipping:shipTo};
  assert.equal(ordinaryAuctionReadbackMatches(pinned,readback),true);
  for(const change of [{accountId:'acct_other'},{livemode:true},{amountCents:12344},{applicationFeeCents:0},
    {currency:'cad'},{shipping:{...shipTo,address:{...shipTo.address,line1:'2 Fixture Lane'}}}])
    assert.equal(ordinaryAuctionReadbackMatches(pinned,{...readback,...change}),false);
});

const now=2_000_000;
const window={opensAtMs:now-2500,closesAtMs:now-1000};
const bid={id:'10000000-0000-4000-8000-000000000005',listingId,sellerId,buyerId,amountCents:12345,placedAtMs:now-1500};
const award={...window,lane:'ordinary_storefront',listingType:'timed_auction',listingId,
  winnerBidId:bid.id,sellerId,buyerId,amountCents:12345,state:'finalized',holdReason:null,finalizedAtMs:now-500};

test('ordinary storefront winner evidence binds an accepted bid and uses a stable listing key',()=>{
  const consent=buildOrdinaryStorefrontConsent(env,storefront,input,bid,window,now);
  const first=buildOrdinaryStorefrontWinnerRequest(env,award,consent,storefront,shipTo,now);
  const retry=buildOrdinaryStorefrontWinnerRequest(env,award,consent,storefront,shipTo,now);
  assert.deepEqual(first,retry);
  assert.equal(first.state,'candidate_only');
  assert.equal(first.applicationFeeCents,864);
  const other='10000000-0000-4000-8000-000000000006';
  const otherConsent=buildOrdinaryStorefrontConsent(env,storefront,input,{...bid,id:other},window,now);
  const conflict=buildOrdinaryStorefrontWinnerRequest(env,{...award,winnerBidId:other},otherConsent,storefront,shipTo,now);
  assert.equal(conflict.requestKey,first.requestKey);
  assert.notEqual(conflict.winnerBidId,first.winnerBidId);
});

test('ordinary storefront rejects losers, holds, future awards, stale terms and changed destinations',()=>{
  const consent=buildOrdinaryStorefrontConsent(env,storefront,input,bid,window,now);
  for(const patch of [{winnerBidId:'10000000-0000-4000-8000-000000000006'},{holdReason:'refund-review'},
    {finalizedAtMs:now+1},{state:'open'},{closesAtMs:now-900},{lane:'official'}]){
    assert.equal(buildOrdinaryStorefrontWinnerRequest(env,{...award,...patch},consent,storefront,shipTo,now),null);
  }
  assert.equal(buildOrdinaryStorefrontWinnerRequest(env,award,{...consent,termsVersion:'old'},storefront,shipTo,now),null);
  assert.equal(buildOrdinaryStorefrontWinnerRequest(env,award,consent,storefront,
    {...shipTo,address:{...shipTo.address,postal_code:'10001'}},now),null);
  assert.equal(buildOrdinaryStorefrontConsent(env,storefront,input,{...bid,placedAtMs:now},window,now),null);
  assert.equal(buildOrdinaryStorefrontConsent(env,storefront,{...input,consent:false},bid,window,now),null);
  assert.equal(buildOrdinaryStorefrontWinnerRequest({...env,VERCEL_ENV:'production'},award,consent,storefront,shipTo,now),null);
});
