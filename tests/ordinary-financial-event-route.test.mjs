import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import Stripe from 'stripe';

const stripe=new Stripe('sk_test_fixture_only');
const scope='https://soldkicks-fixture-extra-a4a9.vercel.app';
const secret='whsec_fixtureOnlyForLocalSigning';
const account='acct_fixtureSeller';
const id='70000000-0000-4000-8000-000000000001';
const order={id,livemode:false,destination:account,charge_id:'ch_fixture',intent_id:'pi_fixture',hold_reason:null};
let writes=0;

function builder(table){
  assert.equal(table,'ordinary_buy_now_orders');
  let matches=true,update=null,columns='';
  const chain={
    update(fields){update=fields;return chain;},
    eq(key,value){matches&&=order[key]===value;return chain;},
    or(filter){
      assert.ok(['hold_reason.is.null','hold_reason.is.null,hold_reason.eq.refund-review'].includes(filter));
      matches&&=order.hold_reason===null||(filter.includes('eq.refund-review')&&order.hold_reason==='refund-review');
      return chain;
    },
    select(key){columns=key;return chain;},
    async maybeSingle(){
      if(!matches)return {data:null,error:null};
      if(update){Object.assign(order,update);writes++;}
      return {data:{[columns]:order[columns]},error:null};
    },
  };return chain;
}

const mock={
  admin:()=>({from:builder}),
  RequestError:class extends Error{},
  ordinaryWebhookConfig:()=>({origin:scope,livemode:false,secrets:{checkout:secret},stripe,platformId:'acct_fixturePlatform'}),
  ordinaryRuntime:async()=>({stripe:{
    charges:{retrieve:async(charge,_params,options)=>{
      assert.equal(options.stripeAccount,account);return {id:charge,livemode:false,payment_intent:'pi_fixture'};
    }},
    paymentIntents:{retrieve:async(id,_params,options)=>{
      assert.equal(options.stripeAccount,account);return {id,livemode:false,metadata:{
        soldkicks_flow:'ordinary-buy-now-direct-v1',soldkicks_order_id:order.id,soldkicks_destination:account,
      }};
    }},
  }}),
  assertOrdinaryWebhookVerificationIsPreLaunch:()=>{throw Error('Unexpected verify-only request');},
};
const symbol=Symbol.for('local-ordinary-financial-event-fixture');
globalThis[symbol]=mock;
const stub='data:text/javascript,'+encodeURIComponent(
  'export const {admin,RequestError,ordinaryWebhookConfig,ordinaryRuntime,assertOrdinaryWebhookVerificationIsPreLaunch}=globalThis[Symbol.for("local-ordinary-financial-event-fixture")];');
const source=new URL('../src/',import.meta.url);
const hooks=registerHooks({resolve(s,c,n){
  if(s==='@/lib/server'||s==='@/lib/ordinary-buy-now-runtime')return {url:stub,shortCircuit:true};
  if(s.startsWith('@/'))return n(new URL(s.slice(2)+'.ts',source).href,c);
  if(s.startsWith('./')&&!s.endsWith('.ts')&&c.parentURL?.startsWith(source.href))return n(s+'.ts',c);
  return n(s,c);
}});
let POST;
try{({POST}=await import('../src/app/api/ordinary-buy-now/checkout-events/route.ts'));}
finally{hooks.deregister();}

async function signed(type,valid=true){
  const payload=JSON.stringify({type,account,livemode:false,data:{object:
    type==='charge.refunded'?{id:'ch_fixture'}:{charge:'ch_fixture'}}});
  const signature=stripe.webhooks.generateTestHeaderString({payload,secret:valid?secret:'local_wrong_secret'});
  return POST(new Request(scope+'/api/ordinary-buy-now/checkout-events',{method:'POST',body:payload,headers:{'stripe-signature':signature}}));
}

test('signed and reordered ordinary events preserve the exact order review and never write twice on replay',async()=>{
  assert.equal((await signed('charge.refunded',false)).status,400);
  assert.equal(writes,0);
  assert.equal((await signed('charge.refunded')).status,204);
  assert.equal(order.hold_reason,'refund-review');
  assert.equal((await signed('charge.dispute.created')).status,204);
  assert.equal(order.hold_reason,'dispute-review');
  assert.equal((await signed('charge.refunded')).status,204);
  assert.equal((await signed('charge.dispute.created')).status,204);
  assert.equal(order.hold_reason,'dispute-review');
  assert.equal(writes,2);
  order.intent_id='pi_different';
  assert.equal((await signed('charge.refunded')).status,503);
  assert.equal(writes,2);
});
