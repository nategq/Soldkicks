import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAuctionBuyerSetup} from '../src/lib/soldkicks-direct-auction-buyer-setup.mjs';
const b='00000000-0000-4000-8000-00000000000';
const a={buyerId:b+'1',roomId:b+'2',roundId:b+'3',consentVersion:'soldkicks-direct-auction-card-v1'};
const row={...a,accountId:'acct_onlyseller',customerId:'cus_onlybuyer',consentId:b+'4',state:'reserved',mayReplay:true};
const metadata={sk_scope:a.consentVersion,sk_round:a.roundId,sk_consent:row.consentId,sk_room:a.roomId};
function fixture(){
  let stored={...row},sample={id:'cs_test_fixture',livemode:false,mode:'setup',status:'open',metadata,customer:row.customerId,
    url:'https://checkout.stripe.com/c/pay/cs_test_fixture'};
  const calls=[];
  const lifecycle={origin:'https://fixture.soldkicks.invalid',mode:'isolated-fixture',authorize:async input=>input.buyerId===a.buyerId};
  const store={scope:'isolated-fixture-test',reserve:async()=>stored,get:async()=>stored,
    bindSession:async(r,i)=>{calls.push(['bind',i]);stored={...r,sessionId:i,state:'session_bound'};return true;},
    markReady:async(r,proof)=>{calls.push(['ready',proof]);stored={...r,paymentMethodId:proof.paymentMethodId,state:'ready'};return true;}};
  const provider={
    async createSetupSession(p,o){calls.push(['create',p,o]);return {stripeAccount:row.accountId,session:sample};},
    async readSession(i,o){calls.push(['get',i,o]);return {stripeAccount:row.accountId,session:sample};},
  };
  return {calls,lifecycle,store,provider,write:x=>{sample={...sample,...x};},entry:buildAuctionBuyerSetup({lifecycle,store,provider}),
    expire:()=>{stored={...stored,mayReplay:false};}};
}
test('isolated card enrollment cannot attach to production storage, or use the production origin',()=>{
  const f=fixture();
  assert.throws(()=>buildAuctionBuyerSetup({...f,store:{...f.store,scope:'production-private-live'}}),/Unavailable/);
  assert.throws(()=>buildAuctionBuyerSetup({...f,lifecycle:{...f.lifecycle,origin:'https://soldkicks.com'}}),/Unavailable/);
});
test('checkout setup uses exact frozen seller and buyer, no card charge, and returns same room; repeat reuses session',async()=>{
  const f=fixture();
  assert.equal((await f.entry.start(a)).state,'setup');
  const [,params,options]=f.calls[0];
  assert.equal(params.mode,'setup');
  assert.deepEqual(params.allowed_payment_method_types,['card']);
  assert.equal(params.payment_method_types,undefined);
  assert.equal(params.customer,row.customerId);
  assert.equal(params.success_url,'https://fixture.soldkicks.invalid/live/'+a.roomId+'?auctionCard=complete');
  assert.equal(options.stripeAccount,row.accountId);
  assert.equal((await f.entry.start(a)).state,'setup');
  assert.equal(f.calls.filter(c=>c[0]==='create').length,1);
  assert.equal((await f.entry.start({...a,buyerId:b+'9'})).state,'unavailable');
});
test('return verifies fresh Checkout scope, consent and attached off-session card; no mode or scope mixup',async()=>{
  const f=fixture();await f.entry.start(a);
  assert.equal((await f.entry.verify(a)).state,'not_ready');
  const pm={id:'pm_fixture',livemode:false,type:'card',customer:row.customerId};
  const setup={id:'seti_fixture',livemode:false,usage:'off_session',status:'succeeded',customer:row.customerId,metadata,payment_method:pm};
  f.write({status:'complete',setup_intent:{...setup,livemode:true}});
  assert.equal((await f.entry.verify(a)).state,'not_ready');
  f.write({setup_intent:{...setup,payment_method:{...pm,customer:'cus_other'}}});
  assert.equal((await f.entry.verify(a)).state,'not_ready');
  f.write({setup_intent:setup});
  assert.equal((await f.entry.verify(a)).state,'ready');
  assert.equal((await f.entry.verify(a)).state,'ready');
  assert.equal(f.calls.filter(c=>c[0]==='ready').length,1);
});
test('expired reservation stays pending before provider creation',async()=>{
  const f=fixture();f.expire();assert.equal((await f.entry.start(a)).state,'pending');
  assert.deepEqual(f.calls,[]);
});
