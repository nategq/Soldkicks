import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const itemId='2c46d06b-0c99-4342-9e04-8e4aa0de21a1';
const buyerId='11111111-1111-4111-8111-111111111111';
const roomId='22222222-2222-4222-8222-222222222222';
class RequestError extends Error{
  constructor(message,status){super(message);this.status=status;}
}
const state={};
const chain=()=>{
  const query={eq:()=>query,or:()=>query,is:()=>query,select:()=>query,
    single:async()=>({data:{brand:'Fixture',model_name:'Pair',shipping_min_days:3,shipping_max_days:6},error:null}),
    maybeSingle:async()=>({data:state.item,error:null}),
    update:value=>{state.bindings.push(value);return {
      eq:()=>query,
    };},
  };
  return query;
};
const services={
  RequestError,origin:()=>'https://soldkicks.test',
  account:async()=>({id:buyerId,stripe_customer_id:'cus_sandbox_fixture'}),
  endpoint:run=>async request=>{
    try{return Response.json(await run(request));}
    catch(error){return Response.json({error:error.message},{status:error.status??500});}
  },
  requireListingTradeAccess:async()=>{},
  admin:()=>({from:()=>chain(),rpc:(name,args)=>{
    state.reservations.push({name,args});
    return {single:async()=>state.reserveError?{error:state.reserveError}:{data:state.order,error:null}};
  }}),
  stripe:()=>{throw Error('Unexpected global Stripe client');},
  stripeForMode:live=>{
    state.liveModes.push(live);
    return {checkout:{sessions:{create:async (payload,options)=>{
      state.sessions.push({payload,options});
      return {id:'cs_live_fixture',livemode:true,url:'https://checkout.stripe.test/official',status:'open',metadata:payload.metadata,amount_total:4900,payment_method_types:state.methods};
    }}}};
  },
};
const symbol=Symbol.for('soldkicks.direct-checkout-mocks');
globalThis[symbol]=services;
const wire='data:text/javascript,'+encodeURIComponent(`export const {RequestError,origin,account,endpoint,requireListingTradeAccess,admin,stripe,stripeForMode}=globalThis[Symbol.for('soldkicks.direct-checkout-mocks')];`);
const noSavedCard='data:text/javascript,'+encodeURIComponent(`export const buyerCard=()=>{throw Error('Official buyers must not use the Sandbox identity');};`);
const hooks=registerHooks({resolve(s,c,n){
  if(s==='@/lib/official-first-sale.mjs')return {shortCircuit:true,url:new URL('../src/lib/official-first-sale.mjs',import.meta.url).href};
  if(s==='@/lib/server')return {shortCircuit:true,url:wire};
  if(s==='@/lib/buyer-card')return {shortCircuit:true,url:noSavedCard};
  if(s==='@/lib/checkout-routing'||s==='@/lib/official-checkout-policy'||s==='@/lib/listing-variant-rollout'){
    return {shortCircuit:true,url:new URL('../src/lib/'+s.split('/').at(-1)+'.ts',import.meta.url).href};
  }
  return n(s,c);
}});
let POST;
try{({POST}=await import('../src/app/api/checkout/route.ts'));}
finally{hooks.deregister();}
function fixture(overrides={}){
  process.env.VERCEL_ENV='production';
  process.env.STRIPE_MODE='test';
  Object.assign(process.env,{OFFICIAL_LIVE_CHECKOUT_ENABLED:'true',OFFICIAL_FIRST_SALE_TAX_CLEARANCE:'verified_nyc_total_4900',
   OFFICIAL_FIRST_SALE_BUYER_ID:buyerId,OFFICIAL_FIRST_SALE_VERIFIED_ADDRESS:JSON.stringify({name:'Fixture',line1:'1 Test St',city:'Queens',borough:'QUEENS',state:'NY',country:'US',postal_code:'11373',nyc_verified_zip:'11373'})});
  Object.assign(state,{item:{listing_type:'buy_now',is_official:true,moderated_at:null,style_code_sku:'KI6822',status:'active',price_cents:4900,seller_id:'platform-fixture',...overrides},
    order:{id:'order-fixture',amount_cents:4900,fee_cents:0,stripe_account_id:null,is_official:true,is_dropship:false,
      payment_livemode:true,sneaker_title:'Fixture Pair',checkout_expires_at:new Date(Date.now()+1800000).toISOString(),stripe_session_id:null},
    methods:['card'],reserveError:null,reservations:[],liveModes:[],sessions:[],bindings:[]});
}
const checkout=(extra={})=>POST(new Request('https://soldkicks.test/api/checkout',
  {method:'POST',body:JSON.stringify({listingId:itemId,...extra})}));

test('tax hold, wrong listing/buyer and drop never reserve or call Stripe',async()=>{
  for(const issue of ['tax','listing','buyer','drop','price']){
    fixture();
    if(issue==='tax')delete process.env.OFFICIAL_FIRST_SALE_TAX_CLEARANCE;
    if(issue==='buyer')process.env.OFFICIAL_FIRST_SALE_BUYER_ID=roomId;
    if(issue==='drop')state.item.is_dropship=true;
    if(issue==='price')state.item.price_cents=4901;
    assert.equal((await checkout(issue==='listing'?{listingId:roomId}:{})).status,409,issue);
    assert.deepEqual([state.liveModes,state.sessions,state.reservations],[[],[],[]]);
  }
});
test('even exact buyer, pair, tax clearance and verified address cannot open production without durable claim',async()=>{
  fixture();
  state.reserveError={code:'PGRST202'};
  const result=await checkout();
  assert.equal(result.status,409);
  assert.match((await result.json()).error,/unavailable/);
  assert.equal(state.reservations[0].name,'reserve_official_first_sale');
  assert.deepEqual([state.liveModes,state.sessions],[[],[]]);
});
test('third-party and Official auctions cannot bypass the fixed-price production route',async()=>{
  for(const item of [{is_official:false},{listing_type:'live_auction'},{listing_type:'timed_auction',storefront_duration_seconds:30}]){
    fixture(item);
    assert.equal((await checkout()).status,409);
    assert.deepEqual(state.sessions,[]);
    assert.deepEqual(state.reservations,[]);
  }
  fixture();
  assert.equal((await checkout({roomId})).status,409);
  assert.equal(state.sessions.length,0);
});
test('no legacy checkout can bypass grouped stock in the isolated Preview',async()=>{
  fixture({listing_group_id:itemId});
  Object.assign(process.env,{VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-smartscan-autoscan',
    NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',OFFICIAL_CHECKOUT_ENABLED:'true',
    LISTING_VARIANTS_PREVIEW_DISABLED:'true'});
  const result=await checkout();
  assert.equal(result.status,409);
  assert.match((await result.json()).error,/size selector/);
  assert.deepEqual(state.reservations,[]);
  assert.deepEqual(state.sessions,[]);
});

test('storefront-only production keeps Official checkout closed and never reserves a stock group',async()=>{
  const productionCanary={SOLDKICKS_STOREFRONT_ROLLOUT:'enabled',
    NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
    SOLDKICKS_VARIANT_BROWSING:'disabled'};
  fixture();
  Object.assign(process.env,productionCanary);
  state.reserveError={code:'P0001',message:'Official first sale unavailable'};
  assert.equal((await checkout()).status,409);
  assert.deepEqual([state.liveModes,state.sessions],[[],[]]);
  fixture({listing_group_id:itemId});
  const blocked=await checkout();
  assert.equal(blocked.status,409);
  assert.match((await blocked.json()).error,/Multi-size checkout is not available/);
  assert.deepEqual([state.reservations,state.sessions],[[],[]]);
});

test('atomic claim is required before the pinned Stripe session is created',async()=>{
  fixture();
  assert.equal((await checkout()).status,200);
  const [claim]=state.reservations,[session]=state.sessions;
  assert.equal(claim.name,'reserve_official_first_sale');
  assert.equal(claim.args.p_ship_sha256,session.payload.metadata.official_shipping_digest);
  assert.equal(session.payload.payment_intent_data.shipping.address.postal_code,'11373');
  assert.equal(session.payload.line_items[0].quantity,1);
  assert.equal(session.payload.line_items[0].price_data.unit_amount,4900);
  assert.equal('shipping_address_collection' in session.payload,false);
  assert.deepEqual(session.payload.allowed_payment_method_types,['card']);
  assert.equal('payment_method_types' in session.payload,false);
});

test('provider mismatch does not bind a session or expose the checkout URL',async()=>{
  for(const methods of [undefined,[],['card','link'],['card','klarna'],['us_bank_account']]){
    fixture();
    state.methods=methods;
    const response=await checkout();
    assert.equal(response.status,500);
    assert.equal(Object.hasOwn(await response.json(),'url'),false);
    assert.equal(state.bindings.length,0);
  }
});
