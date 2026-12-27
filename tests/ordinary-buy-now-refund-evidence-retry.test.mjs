import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const root=process.cwd();
const require=createRequire(root+'/package.json');
const ts=require('typescript');
const Stripe=require('stripe');
const sdk=new Stripe('sk_test_localFixtureSigningOnly');
const origin='https://fixture.invalid', key=['whsec','FixtureOnlySyntheticRefundRetrySecret'].join('_');
const account='acct_fixtureseller', orderId='10000000-0000-4000-8000-000000000001';
const chargeId='ch_fixture', intentId='pi_fixture', total=2200;
const event={id:'evt_fixture',object:'event',type:'charge.refunded',livemode:true,account,data:{object:{id:chargeId,object:'charge'}}};
let hold=null, pending=true, recorded=0;
const stripe={
 webhooks:sdk.webhooks,
 charges:{retrieve:async(id,_params,options)=>{
  assert.equal(id,chargeId);assert.equal(options.stripeAccount,account);
  return {id:chargeId,payment_intent:intentId,livemode:true,currency:'usd',amount:total,amount_captured:total,
    amount_refunded:total,refunded:true,disputed:false,paid:true,captured:true,status:'succeeded'};
 }},
 paymentIntents:{retrieve:async(id,_params,options)=>{
  assert.equal(id,intentId);assert.equal(options.stripeAccount,account);
  return {id:intentId,livemode:true,metadata:{soldkicks_flow:'ordinary-buy-now-direct-v1',soldkicks_order_id:orderId,soldkicks_destination:account}};
 }},
 refunds:{list:async(params,options)=>{
  assert.equal(params.charge,chargeId);assert.equal(options.stripeAccount,account);
  return {has_more:false,data:[{id:'re_fixture',currency:'usd',charge:chargeId,payment_intent:intentId,amount:total,status:pending?'pending':'succeeded'}]};
 }},
};
const db={from(table){
 assert.equal(table,'ordinary_buy_now_orders');
 let next;
 const q={update:x=>(next=x.hold_reason,q),select:()=>q,eq:()=>q,or:()=>q,maybeSingle:async()=>{
   if(next){if(hold!==null)return {data:null,error:null};hold=next;return {data:{id:orderId},error:null};}
   return {data:{state:'paid',hold_reason:hold,total_cents:total},error:null};
 }};
 return q;
},rpc:async(name,p)=>{
 if(name==='ordinary_buy_now_live_beta_attested')return {data:p.p_order===orderId,error:null};
 assert.equal(name,'ordinary_buy_now_live_beta_full_refund');
 assert.equal(p.p_order,orderId);assert.equal(p.p_event,event.id);assert.equal(p.p_amount,total);
 recorded++;return {data:true,error:null};
}};
const deps={
 '@/lib/server':{admin:()=>db,RequestError:class extends Error{}},
 '@/lib/ordinary-buy-now-runtime':{ordinaryWebhookConfig:()=>({origin,livemode:true,platformId:'acct_fixtureplatform',secrets:{checkout:key},stripe}),ordinaryRuntime:async()=>({stripe})},
 '@/lib/ordinary-buy-now-payments':{ordinaryDirectFlow:'ordinary-buy-now-direct-v1'},
 '@/lib/ordinary-buy-now-cap-rehearsal':{ordinaryBuyNowCapRehearsal:()=>false},
 './ordinary-buy-now-cap-rehearsal':{ordinaryBuyNowCapRehearsal:()=>false},
 '@/lib/ordinary-buy-now-onboarding':{ordinaryAccountId:/^acct_[a-z]+$/},
 '@/lib/ordinary-beta-shipping':{},
};
function load(p){
 const exports={};
 const source=readFileSync(root+'/'+p,'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(compiled,{exports,require:x=>deps[x]??require(x),URL,Request,Response,Buffer,TextDecoder});
 return exports;
}
deps['@/lib/ordinary-financial-review']=load('src/lib/ordinary-financial-review.ts');
deps['@/lib/marketplace-preview-carrier']=load('src/lib/marketplace-preview-carrier.ts');
deps['@/lib/ordinary-buy-now-refund-reconciliation']=load('src/lib/ordinary-buy-now-refund-reconciliation.ts');
const {POST}=load('src/app/api/ordinary-buy-now/checkout-events/route.ts');
const submit=()=>{const payload=JSON.stringify(event);return POST(new Request(origin+'/api/ordinary-buy-now/checkout-events',{
  method:'POST',body:payload,headers:{'stripe-signature':sdk.webhooks.generateTestHeaderString({payload,secret:key})},
}));};
test('signed full refund retry stays held until exact provider evidence can be recorded',async()=>{
 assert.equal((await submit()).status,503);
 assert.equal(hold,'refund-review');
 assert.equal(recorded,0);
 pending=false;
 assert.equal((await submit()).status,204);
 assert.equal(recorded,1);
 hold='dispute-review';
 assert.equal((await submit()).status,204);
 assert.equal(recorded,1);
});
