import assert from 'node:assert/strict';
import {test} from 'node:test';
import {registerHooks} from 'node:module';
const listing='22222222-2222-4222-8222-222222222222';
const order='11111111-1111-4111-8111-111111111111';
const hostname='soldkicks-qa-fixture.vercel.app';
const base='https://'+hostname;
const flow='soldkicks_official_variant_sandbox_v2';
const st={};
class RequestError extends Error{constructor(message,status){super(message);this.status=status;}}
const stripe={
  balance:{retrieve:async()=>({livemode:st.liveBalance})},
  checkout:{sessions:{
    create:async args=>{st.calls.push(['create',args]);return st.session;},
    retrieve:async()=>st.session,
    expire:async()=>{st.calls.push(['expire_session']);return {...st.session,status:'expired',payment_status:'unpaid'};},
  }},
  paymentIntents:{retrieve:async()=>st.intent},
};
const from=(table)=>{
  let update;
  const q={select:()=>q,eq:()=>q,or:()=>q,update:data=>{update=data;return q;},maybeSingle:async()=>{
    if(update)st.calls.push(['update',update]);
    return {data:table==='official_order_details'?{payment_intent_id:st.savedIntent}:st.order};
  }};
  return q;
};
globalThis[Symbol.for('sk.variant.route.mock')]={
  account:async()=>{st.calls.push(['account']);return {id:'buyer'};},
  viewer:async()=>({email:st.email,email_confirmed_at:'yes'}),
  admin:()=>({from,rpc:async(name,params)=>{
    st.calls.push([name,params]);return {data:name.startsWith('reserve_')?st.order:!st.replayed};
  }}),
  RequestError,requireListingTradeAccess:async()=>{},
  endpoint:cb=>async request=>{
    try{return Response.json(await cb(request));}
    catch(error){return Response.json({error:error.message},{status:error.status??400});}
  },
  officialVariantQaStripe:async()=>{if(st.liveBalance)throw new RequestError('Wrong Stripe mode.',409);return stripe;},
};
const hook=registerHooks({resolve(name,context,next){
  if(name==='@/lib/server'||name==='@/lib/official-variant-qa-stripe')
    return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(
      "export const {account,viewer,admin,RequestError,requireListingTradeAccess,endpoint,officialVariantQaStripe}=globalThis[Symbol.for('sk.variant.route.mock')];")};
  if(name==='@/lib/official-variant-qa-environment')
    return {shortCircuit:true,url:new URL('../src/lib/official-variant-qa-environment.ts',import.meta.url).href};
  return next(name,context);
}});
let POST,GET;
try{({POST,GET}=await import('../src/app/api/official-variant-sandbox/route.ts'));}
finally{hook.deregister();}
function fixture(){
  Object.assign(process.env,{
    ADMIN_EMAIL:'configured-owner@example.com',
    VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-smartscan-autoscan',VERCEL_URL:hostname,
    OFFICIAL_VARIANT_SANDBOX:'enabled',STRIPE_MODE:'test',OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:'uorfkmptxsgwdkezacyc',
    NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture',
    OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_test_fictionalkey',OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM:'acct_1UhOA1LgC2aFSiLC',
  });
  Object.assign(st,{calls:[],email:'qa-buyer@soldkicks-sandbox.invalid',liveBalance:false,replayed:false,savedIntent:'pi_QAPaid',
    order:{id:order,listing_id:listing,buyer_id:'buyer',status:'pending',stripe_session_id:null,quantity:2,unit_price_cents:9000,
      amount_cents:18000,is_official:true,official_variant_sandbox:true,official_preview_auction_id:null,payment_livemode:false,
      is_dropship:false,fee_cents:0,stripe_account_id:'',checkout_expires_at:'2026-12-05T01:00:00Z',sneaker_title:'Jordan Sandbox QA'},
    session:{id:'cs_test_Open1',url:'https://checkout.stripe.com/test',livemode:false,mode:'payment',currency:'usd',
      amount_total:18000,status:'open',payment_status:'unpaid',metadata:{flow,qa_order_id:order}}});
}
const start={action:'start',quantity:2,listingId:listing};
const post=(body,origin=base)=>POST(new Request(base+'/api/official-variant-sandbox',{method:'POST',headers:{origin},body:JSON.stringify(body)}));
test('rejects production, generic Preview, live DB and foreign Origin before accessing services',async()=>{
  fixture();process.env.VERCEL_ENV='production';assert.equal((await post(start)).status,404);
  fixture();process.env.VERCEL_GIT_COMMIT_REF='other';assert.equal((await post(start)).status,404);
  fixture();process.env.NEXT_PUBLIC_SUPABASE_URL='https://aloahvgxogdhyflipppr.supabase.co';
  assert.equal((await post(start)).status,404);
  fixture();process.env.OFFICIAL_VARIANT_SANDBOX='disabled';assert.equal((await post(start)).status,404);
  fixture();process.env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM='acct_unrelated';assert.equal((await post(start)).status,404);
  fixture();process.env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY='sk_live_fakeexample';assert.equal((await post(start)).status,404);
  fixture();assert.equal((await post(start,'https://soldkicks.com')).status,403);
  assert.deepEqual(st.calls,[]);
});
test('rejects the wrong Stripe mode before reserving stock and rejects a non-fixture buyer',async()=>{
  fixture();st.liveBalance=true;assert.equal((await post(start)).status,409);
  assert.deepEqual(st.calls.map(x=>x[0]),['account']);
  fixture();st.email='not-a-test-buyer@example.com';assert.equal((await post(start)).status,403);
  assert.deepEqual(st.calls,[]);
});
test('creates and binds a direct Checkout session with exact selected quantity and price',async()=>{
  fixture();
  const response=await post(start);
  assert.equal(response.status,200);assert.equal((await response.json()).orderId,order);
  assert.deepEqual(st.calls.map(x=>x[0]),['account','reserve_official_variant_sandbox_checkout','create','update']);
  const args=st.calls[2][1];
  assert.equal(args.line_items[0].quantity,2);
  assert.equal(args.line_items[0].price_data.unit_amount,9000);
  assert.deepEqual(args.payment_intent_data,{metadata:{flow,qa_order_id:order}});
  assert.equal(args.metadata.order_id,undefined);
  assert.equal(args.metadata.official_order_id,undefined);
});
test('verifies paid provider evidence then uses app completion for test mode only; replay stays paid',async()=>{
  fixture();
  st.order.stripe_session_id='cs_test_Open1';
  Object.assign(st.session,{status:'complete',payment_status:'paid',payment_intent:'pi_QAPaid'});
  st.intent={id:'pi_QAPaid',livemode:false,metadata:{flow,qa_order_id:order},status:'succeeded',currency:'usd',amount:18000,
    amount_received:18000,application_fee_amount:null,latest_charge:{livemode:false,captured:true,paid:true,amount_refunded:0,
      disputed:false,amount_captured:18000,payment_method_details:{type:'card'}}};
  const payload={action:'read',orderId:order};
  const response=await post(payload);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{status:'paid',quantity:2,amountCents:18000,reconciled:true});
  const args=st.calls.find(([name])=>name==='complete_official_checkout')[1];
  assert.equal(args.p_livemode,false);assert.equal(args.p_email,null);assert.equal(args.p_shipping,null);
  st.replayed=true;
  assert.equal((await (await post(payload)).json()).reconciled,false);
  st.calls=[];st.intent.livemode=true;
  assert.equal((await post(payload)).status,409);
  assert.deepEqual(st.calls,[['account']]);
});
test('restores only when Stripe confirms terminal unpaid session',async()=>{
  fixture();st.order.stripe_session_id='cs_test_Open1';
  assert.equal((await (await post({action:'read',orderId:order})).json()).status,'pending');
  assert.deepEqual(st.calls,[['account']]);
  const response=await post({action:'expire',orderId:order});
  assert.equal(response.status,200);assert.equal((await response.json()).status,'expired');
  assert.deepEqual(st.calls.at(-1),['update',{status:'expired'}]);
});

const check=(origin=base,site='same-origin')=>GET(new Request(base+'/api/official-variant-sandbox',{
  headers:{origin,'sec-fetch-site':site},
}));
test('no-write connection check is private, fail closed, and never discloses key material',async()=>{
  fixture();process.env.VERCEL_ENV='production';assert.equal((await check()).status,404);
  fixture();assert.equal((await check('https://soldkicks.com','cross-site')).status,403);
  fixture();st.email='non-owner@example.com';assert.equal((await check()).status,404);
  fixture();st.email='configured-owner@example.com';
  process.env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY='sk_live_sensitive_fixture_donotreturn';
  const blocked=await check();
  assert.equal(blocked.status,409);
  const diagnostic=await blocked.text();
  assert.match(diagnostic,/dedicated SoldKicks Stripe Sandbox/);
  assert.doesNotMatch(diagnostic,/sk_live|sensitive_fixture/);
  fixture();st.liveBalance=true;
  assert.equal((await check()).status,409);
  fixture();st.email='configured-owner@example.com';
  const verified=await check();
  assert.deepEqual(await verified.json(),{state:'verified'});
  assert.equal(verified.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(st.calls,[]);
  assert.equal((await post(start)).status,403);
});
const legacy='soldkicks_official_variant_sandbox_v1';
function paidEvidence(version=flow){
  const metadata=version===legacy?{flow:version,order_id:order}:{flow:version,qa_order_id:order};
  st.order.stripe_session_id='cs_test_Open1';
  Object.assign(st.session,{status:'complete',payment_status:'paid',payment_intent:'pi_QAPaid',metadata});
  st.intent={id:'pi_QAPaid',livemode:false,metadata,status:'succeeded',currency:'usd',amount:18000,
    amount_received:18000,application_fee_amount:null,latest_charge:{livemode:false,captured:true,paid:true,amount_refunded:0,
      disputed:false,amount_captured:18000,payment_method_details:{type:'card'}}};
}
test('legacy paid evidence is verified only for its owner, saved intent and terminal reconciliation, without mutation',async()=>{
  fixture();paidEvidence(legacy);st.order.status='awaiting_shipment';
  const payload={action:'read',orderId:order};
  assert.deepEqual(await (await post(payload)).json(),{status:'paid',quantity:2,amountCents:18000,reconciled:false});
  assert.equal((await post({action:'expire',orderId:order})).status,409);
  st.savedIntent='pi_QAForeign';
  assert.equal((await post(payload)).status,409);
  st.savedIntent='pi_QAPaid';st.intent.metadata.order_id=listing;
  assert.equal((await post(payload)).status,409);
  paidEvidence(legacy);st.order.status='pending';
  assert.equal((await post(payload)).status,409);
  st.order.buyer_id='another-fixture';
  assert.equal((await post(payload)).status,409);
  assert.ok(st.calls.every(([call])=>call==='account'));
});
test('expired original-branch test orders and replayed current payments do not write or release stock again',async()=>{
  fixture();st.order.status='expired';st.order.stripe_session_id='cs_test_Open1';
  Object.assign(st.session,{status:'expired',metadata:{flow:legacy,order_id:order}});
  assert.deepEqual(await (await post({action:'read',orderId:order})).json(),{status:'expired',quantity:2,amountCents:18000});
  assert.equal((await post({action:'expire',orderId:order})).status,409);
  fixture();paidEvidence();st.order.status='awaiting_shipment';
  assert.deepEqual(await (await post({action:'read',orderId:order})).json(),{status:'paid',quantity:2,amountCents:18000,reconciled:false});
  assert.ok(st.calls.every(([call])=>call==='account'));
});

test('current QA verification rejects generic webhook metadata instead of consuming that order',async()=>{
  fixture();paidEvidence();st.session.metadata.order_id=order;
  assert.equal((await post({action:'read',orderId:order})).status,409);
  fixture();paidEvidence();st.intent.metadata.official_order_id=order;
  assert.equal((await post({action:'read',orderId:order})).status,409);
  assert.ok(st.calls.every(([call])=>call==='account'));
});
