import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import Stripe from 'stripe';

const hook=registerHooks({resolve(s,c,n){
  if(s==='./ordinary-buy-now-cap-rehearsal'&&c.parentURL?.includes('ordinary-buy-now-refund-reconciliation'))return n(s+'.ts',c);
  return n(s,c);
}});
let reconcileOrdinarySandboxFullRefund;
try{({reconcileOrdinarySandboxFullRefund}=await import('../src/lib/ordinary-buy-now-refund-reconciliation.ts'));}
finally{hook.deregister();}

const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-buyer-order-status-review',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',ORDINARY_BUY_NOW_ENABLED:'sandbox',
  ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL:'1'};
const order={id:'70000000-0000-4000-8000-000000000001',accountId:'acct_fixtureSeller',
  chargeId:'ch_fixture',intentId:'pi_fixture',totalCents:10000,livemode:false,state:'paid',holdReason:'refund-review'};
const sdk=new Stripe('sk_test_local_fixture');
const secret='whsec_local_fixture_only';
function fixtureEvent(changes={}){
  const payload=JSON.stringify({id:'evt_fixture',type:'charge.refunded',livemode:false,account:order.accountId,
    data:{object:{id:order.chargeId}},...changes});
  return sdk.webhooks.constructEvent(payload,sdk.webhooks.generateTestHeaderString({payload,secret}),secret);
}
function verifiedCharge(changes={}){
  return {id:order.chargeId,payment_intent:order.intentId,livemode:false,currency:'usd',
    amount:10000,amount_captured:10000,amount_refunded:10000,refunded:true,
    disputed:false,paid:true,captured:true,status:'succeeded',...changes};
}
const refund=(id,amount,status='succeeded',changes={})=>({id,amount,status,currency:'usd',
  charge:order.chargeId,payment_intent:order.intentId,...changes});
const full=()=>[refund('re_part1',4000),refund('re_part2',6000)];
function fixture(charge=verifiedCharge(),refunds={data:full(),has_more:false},recorded=true){
  const reads=[],writes=[];
  const stripe={charges:{retrieve:async(id,params,options)=>{reads.push({id,options});return charge;}},
    refunds:{list:async(params,options)=>{reads.push({params,options});return refunds;}}};
  const record=async proof=>{writes.push(proof);return recorded;};
  return {reads,writes,stripe,record};
}

test('only a complete, successful, exact connected-account refund may reach the private writer',async()=>{
  const x=fixture();
  assert.equal(await reconcileOrdinarySandboxFullRefund(env,fixtureEvent(),order,x.stripe,x.record),'recorded');
  assert.deepEqual(x.reads,[{id:order.chargeId,options:{stripeAccount:order.accountId}},
    {params:{charge:order.chargeId,limit:25},options:{stripeAccount:order.accountId}}]);
  assert.deepEqual(x.writes,[{orderId:order.id,accountId:order.accountId,chargeId:order.chargeId,
    totalCents:10000,eventId:'evt_fixture',disputed:false}]);
  const hold=fixture(verifiedCharge(),{data:full(),has_more:false},false);
  assert.equal(await reconcileOrdinarySandboxFullRefund(env,fixtureEvent(),order,hold.stripe,hold.record),'review_required');
});

test('partial, pending, paginated, duplicated and disputed refunds do not release beta capacity',async()=>{
  for(const x of [
    fixture(verifiedCharge({amount_refunded:4000,refunded:false})),
    fixture(verifiedCharge({disputed:true})),
    fixture(verifiedCharge({payment_intent:'pi_another'})),
    fixture(verifiedCharge(),{data:full(),has_more:true}),
    fixture(verifiedCharge(),{data:[refund('re_part1',4000),refund('re_part2',6000,'pending')],has_more:false}),
    fixture(verifiedCharge(),{data:[refund('re_part1',4000),refund('re_part1',6000)],has_more:false}),
    fixture(verifiedCharge(),{data:[refund('re_part1',10000,'failed')],has_more:false}),
    fixture(verifiedCharge(),{data:[refund('re_part1',10000,'succeeded',{charge:'ch_other'})],has_more:false}),
  ]){
    assert.equal(await reconcileOrdinarySandboxFullRefund(env,fixtureEvent(),order,x.stripe,x.record),'review_required');
    assert.equal(x.writes.length,0);
  }
  const x=fixture();
  assert.equal(await reconcileOrdinarySandboxFullRefund(env,fixtureEvent({account:'acct_other'}),order,x.stripe,x.record),'not_applicable');
  assert.equal(await reconcileOrdinarySandboxFullRefund({...env,VERCEL_ENV:'production'},fixtureEvent(),order,x.stripe,x.record),'not_applicable');
  assert.equal(await reconcileOrdinarySandboxFullRefund(env,fixtureEvent(),{...order,holdReason:'dispute-review'},x.stripe,x.record),'not_applicable');
  assert.equal(x.reads.length,0);
});
