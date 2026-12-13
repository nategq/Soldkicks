import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import Stripe from 'stripe';

test('capped checkout rejects unattested orders and verifies replay during an intake pause',async()=>{
  const origin='https://soldkicks-fixture-extra-a4a9.vercel.app',orderId='00000000-0000-4000-8000-000000000005';
  const sellerId='00000000-0000-4000-8000-000000000007',account='acct_testFixtureSeller',sessionId='cs_test_fundedFixture';
  const intentId='pi_fundedFixture',chargeId='ch_fundedFixture',secret='whsec_localFixtureCheckout';
  const sign=new Stripe('sk_test_onlyLocalFixture');
  const metadata={soldkicks_flow:'ordinary-buy-now-direct-v1',soldkicks_order_id:orderId,soldkicks_seller:sellerId,soldkicks_destination:account};
  const shipTo={name:'Fixture buyer',address:{line1:'1 Fixture Lane',city:'Newark',state:'NJ',postal_code:'07101',country:'US'}};
  const state={attested:false,unavailable:false,pinned:shipTo,shipping:shipTo,fee:1750,reads:0,settle:[]};
  const stripe={
    checkout:{sessions:{async retrieve(id,_params,options){
      assert.equal(id,sessionId);assert.equal(options.stripeAccount,account);state.reads++;
      return {id,livemode:false,client_reference_id:orderId,metadata,mode:'payment',status:'complete',
        payment_status:'paid',currency:'usd',amount_total:25000,payment_intent:intentId};
    }}},
    paymentIntents:{async retrieve(id,_params,options){
      assert.equal(id,intentId);assert.equal(options.stripeAccount,account);state.reads++;
      return {id,livemode:false,status:'succeeded',latest_charge:chargeId,currency:'usd',amount_received:25000,
        application_fee_amount:state.fee,metadata,shipping:state.shipping};
    }},
  };
  const db={
    from(table){assert.equal(table,'ordinary_buy_now_orders');const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{
      id:orderId,state:'reserved',session_id:sessionId,seller_id:sellerId,destination:account,total_cents:25000,
      livemode:false,beta_ship_to:state.pinned},error:null})};return q;},
    async rpc(method,args){
      if(method==='ordinary_buy_now_cap_rehearsal_order_attested'){
        assert.deepEqual(args,{p_order:orderId});return {data:state.attested,error:state.unavailable?{code:'42501'}:null};
      }
      assert.equal(method,'settle_ordinary_buy_now');state.settle.push(args);return {error:null};
    },
  };
  const fixture=Symbol.for('ordinary-buy-now-cap-callback-fixture');
  globalThis[fixture]={origin,sign,secret,stripe,db};
  const stub=s=>'data:text/javascript,'+encodeURIComponent(s);
  const cfg="const f=globalThis[Symbol.for('ordinary-buy-now-cap-callback-fixture')];";
  const base=new URL('../src/',import.meta.url);
  const hook=registerHooks({resolve(s,c,n){
    if(s==='@/lib/server')return {url:stub(cfg+"export class RequestError extends Error {constructor(message,status){super(message);this.status=status}};export const admin=()=>f.db;"),shortCircuit:true};
    if(s==='@/lib/ordinary-buy-now-runtime')return {url:stub(cfg+"export const ordinaryWebhookConfig=()=>({origin:f.origin,stripe:f.sign,secrets:{checkout:f.secret},livemode:false,verifyOnly:false,platformId:'acct_1UhOA1LgC2aFSiLC'});export const ordinaryRuntime=async()=>({stripe:f.stripe});export const assertOrdinaryWebhookVerificationIsPreLaunch=()=>{throw Error('not verifier')};"),shortCircuit:true};
    if(s.startsWith('@/'))return n(new URL(s.slice(2)+'.ts',base).href,c);
    if(s.startsWith('./')&&!s.endsWith('.ts')&&c.parentURL?.startsWith(base.href))return n(s+'.ts',c);
    return n(s,c);
  }});
  const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-buyer-order-status-review',
    NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',ORDINARY_BUY_NOW_ENABLED:'sandbox',
    ORDINARY_BUY_NOW_INTAKE_PAUSED:'1',ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL:'1'};
  const baseline=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    Object.assign(process.env,env);
    const {POST}=await import('../src/app/api/ordinary-buy-now/checkout-events/route.ts');
    const call=()=>{
      const payload=JSON.stringify({id:'evt_fundedFixture',object:'event',type:'checkout.session.completed',account,
        livemode:false,data:{object:{id:sessionId,metadata}}});
      return POST(new Request(origin+'/api/ordinary-buy-now/checkout-events',{method:'POST',body:payload,
        headers:{'stripe-signature':sign.webhooks.generateTestHeaderString({payload,secret})}}));
    };
    assert.equal((await call()).status,409);assert.equal(state.reads,0);
    state.unavailable=true;assert.equal((await call()).status,503);assert.equal(state.reads,0);state.unavailable=false;
    state.attested=true;state.pinned=null;assert.equal((await call()).status,409);state.pinned=shipTo;
    state.shipping={...shipTo,address:{...shipTo.address,line1:'2 Fixture Lane'}};assert.equal((await call()).status,409);state.shipping=shipTo;
    state.fee=1700;assert.equal((await call()).status,503);state.fee=1750;assert.equal(state.settle.length,0);
    assert.equal((await call()).status,204);assert.equal((await call()).status,204);
    const expected={p_order:orderId,p_session:sessionId,p_intent:intentId,p_charge:chargeId,p_shipping:shipTo};
    assert.deepEqual(state.settle,[expected,expected]);
  }finally{
    hook.deregister();delete globalThis[fixture];
    for(const [k,v] of Object.entries(baseline)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  }
});
