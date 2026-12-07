import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {buildAuctionStripeEventVerifier} from '../src/lib/soldkicks-live-direct-auction-stripe-event.mjs';
import {reconcileAuctionTerminal} from '../src/lib/soldkicks-live-direct-auction-timer-worker.mjs';

const secret='whsec_fixtureOnlySecret00000001';
const roundId='10000000-0000-0000-0000-000000000001';
const claimKey='10000000-0000-0000-0000-000000000002';
const claim={
  roundId,claimKey,intentId:'pi_exact',sellerAccount:'acct_connected',
  bidId:'10000000-0000-0000-0000-000000000003',
  buyerId:'10000000-0000-0000-0000-000000000004',
  sellerId:'10000000-0000-0000-0000-000000000005',
  consentId:'10000000-0000-0000-0000-000000000006',
  amountCents:1100,feeCents:77,customerId:'cus_buyer',paymentMethodId:'pm_buyer',
};
const metadata={soldkicks_auction_round:roundId,soldkicks_auction_claim:claimKey};
const event={
  id:'evt_exact',account:claim.sellerAccount,type:'payment_intent.succeeded',livemode:true,
  data:{object:{id:claim.intentId,object:'payment_intent',livemode:true,metadata}},
};
const charge={object:'charge',id:'ch_exact',payment_intent:claim.intentId,livemode:true,
  currency:'usd',paid:true,captured:true,status:'succeeded',amount_captured:1100};
const intent={object:'payment_intent',id:claim.intentId,livemode:true,
  metadata,status:'succeeded',amount:1100,amount_received:1100,amount_capturable:0,
  currency:'usd',application_fee_amount:77,capture_method:'automatic',
  latest_charge:charge,customer:'cus_buyer',payment_method:'pm_buyer'};

// Stripe SDK handles genuine HMAC verification; provider observation injected.
const sdk=new Stripe('sk_test_fixtureNeverUsed');
function makeRequest(value=event,opts={}){
  const payload=typeof value==='string'?value:JSON.stringify(value);
  const signature=sdk.webhooks.generateTestHeaderString({
    payload,secret,...(opts.timestamp?{timestamp:opts.timestamp}:{}),
  });
  return new Request('https://fixture.soldkicks.invalid/stripe',{
    method:'POST',headers:{'stripe-signature':opts.signature??signature},
    body:opts.tamper?payload+' ':payload,
  });
}
function fixture({observed=intent,stored=claim,expectedLivemode=true}={}){
  const calls=[];
  const readFrozenClaim=async(...args)=>{calls.push(['claim',...args]);return stored;};
  const stripe={webhooks:sdk.webhooks,
    paymentIntents:{async retrieve(...args){calls.push(['provider',...args]);return observed;}}};
  const verify=buildAuctionStripeEventVerifier({
    stripe, signingSecret:secret, platformAccountId:'acct_platform', expectedLivemode, readFrozenClaim,
  });
  return {verify,calls,readFrozenClaim};
}
test('raw Stripe signature binds current Intent and expanded Charge to the exact stored connected account',async()=>{
  const {verify,calls}=fixture();
  const result=await verify(makeRequest());
  assert.deepEqual(calls,[['claim',roundId,claimKey],
    ['provider',claim.intentId,{expand:['latest_charge']},{stripeAccount:claim.sellerAccount}]]);
  assert.deepEqual(result.charge,charge);
  assert.equal(result.provider.intent.latest_charge,charge.id);
  assert.equal(result.provider.stripeAccount,claim.sellerAccount);
});
test('tampered, stale, oversize, wrong-type, test-mode or platform events never read the claim',async()=>{
  const {verify,calls}=fixture();
  const stale=Math.floor(Date.now()/1000)-600;
  const wrong=[
    makeRequest(event,{tamper:true}),makeRequest(event,{timestamp:stale}),makeRequest('x'.repeat(256*1024+1)),
    makeRequest({...event,type:'payment_intent.processing'}),
    makeRequest({...event,livemode:false}),makeRequest({...event,account:'acct_platform'}),
  ];
  for(const req of wrong)assert.equal(await verify(req),null);
  assert.deepEqual(calls,[]);
});
test('signed but unknown intent or different connected account cannot select the API context',async()=>{
  const {verify,calls}=fixture();
  assert.equal(await verify(makeRequest({...event,account:'acct_wrong'})),null);
  assert.equal(await verify(makeRequest({...event,data:{object:{...event.data.object,id:'pi_wrong'}}})),null);
  assert.deepEqual(calls,[['claim',roundId,claimKey],['claim',roundId,claimKey]]);
});
test('matching signed snapshot does not override a mismatched current Intent or latest Charge',async()=>{
  for(const observed of [{...intent,status:'processing'},
    {...intent,metadata:{...metadata,soldkicks_auction_claim:roundId}},
    {...intent,latest_charge:'ch_unexpanded'},
    {...intent,latest_charge:{...charge,payment_intent:'pi_other'}},
    {...intent,latest_charge:null}]){
    const {verify}=fixture({observed});
    assert.equal(await verify(makeRequest()),null);
  }
});
test('verified terminal port reaches worker, preserves paid-only proof, and repeats the same event ID on replay',async()=>{
  const {verify,readFrozenClaim}=fixture();
  const writes=new Map();
  const result=request=>reconcileAuctionTerminal(request,{verifySignedEvent:verify,
    store:{readFrozenClaim,async commitVerifiedTerminal(row){
      assert.equal(row.action,'paid_order');
      if(writes.has(row.eventId))return 'duplicate';
      writes.set(row.eventId,row);return 'applied';
    }}});
  assert.deepEqual(await result(makeRequest()),{state:'applied'});
  assert.deepEqual(await result(makeRequest()),{state:'duplicate'});
  assert.equal(writes.size,1);
});
test('a verified canceled Intent must be demonstrably uncaptured before relist',async()=>{
  const canceled={...intent,status:'canceled',amount_received:0,latest_charge:null};
  const raw=()=>makeRequest({...event,type:'payment_intent.canceled'});
  const valid=fixture({observed:canceled});
  let calls=0;
  const run=(f)=>reconcileAuctionTerminal(raw(),{verifySignedEvent:f.verify,
    store:{readFrozenClaim:f.readFrozenClaim,async commitVerifiedTerminal(row){
      assert.equal(row.action,'zero_capture_relist');calls++;return 'applied';
    }}});
  assert.deepEqual(await run(valid),{state:'applied'});
  assert.deepEqual(await run(fixture({observed:{...canceled,latest_charge:charge}})),{state:'review'});
  assert.equal(calls,1);
});

test('Sandbox mode verifies matching signed provider records and rejects either direction of mode crossing',async()=>{
  const sandboxEvent={...event,livemode:false,data:{object:{...event.data.object,livemode:false}}};
  const sandboxIntent={...intent,livemode:false,latest_charge:{...charge,livemode:false}};
  const f=fixture({expectedLivemode:false,observed:sandboxIntent});
  assert.equal((await f.verify(makeRequest(sandboxEvent))).provider.intent.livemode,false);
  assert.equal(await f.verify(makeRequest(event)),null);
  assert.equal(await fixture().verify(makeRequest(sandboxEvent)),null);
  assert.equal(await fixture({expectedLivemode:false}).verify(makeRequest(sandboxEvent)),null);
  assert.equal(await fixture({expectedLivemode:false,observed:{...sandboxIntent,latest_charge:charge}})
    .verify(makeRequest(sandboxEvent)),null);
  assert.throws(()=>buildAuctionStripeEventVerifier({
    signingSecret:secret,platformAccountId:'acct_platform',stripe:sdk,readFrozenClaim:async()=>claim,
  }),/Missing/);
});
