import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const itemId='11111111-1111-4111-8111-111111111111';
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
  account:async()=>({id:'buyer-fixture',stripe_customer_id:'cus_sandbox_fixture'}),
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
      return {id:'cs_live_fixture',livemode:true,url:'https://checkout.stripe.test/official',status:'open',metadata:payload.metadata,currency:'usd',amount_total:payload.line_items[0].quantity*payload.line_items[0].price_data.unit_amount};
    }}}};
  },
};
const symbol=Symbol.for('soldkicks.direct-checkout-mocks');
globalThis[symbol]=services;
const wire='data:text/javascript,'+encodeURIComponent(`export const {RequestError,origin,account,endpoint,requireListingTradeAccess,admin,stripe,stripeForMode}=globalThis[Symbol.for('soldkicks.direct-checkout-mocks')];`);
const noSavedCard='data:text/javascript,'+encodeURIComponent(`export const buyerCard=()=>{throw Error('Official buyers must not use the Sandbox identity');};`);
const hooks=registerHooks({resolve(s,c,n){
  if(s==='@/lib/server')return {shortCircuit:true,url:wire};
  if(s==='@/lib/buyer-card')return {shortCircuit:true,url:noSavedCard};
  if(s==='@/lib/checkout-routing'||s==='@/lib/official-checkout-policy'){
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
  process.env.OFFICIAL_LIVE_CHECKOUT_ENABLED='true';
  Object.assign(state,{item:{listing_type:'buy_now',is_official:true,moderated_at:null,seller_id:'platform-fixture',...overrides},
    order:{id:'order-fixture',amount_cents:10500,fee_cents:0,stripe_account_id:null,is_official:true,is_dropship:false,
      payment_livemode:true,sneaker_title:'Fixture Pair',checkout_expires_at:new Date(Date.now()+1800000).toISOString(),stripe_session_id:null},
    reserveError:null,reservations:[],liveModes:[],sessions:[],bindings:[]});
}
const checkout=(extra={})=>POST(new Request('https://soldkicks.test/api/checkout',
  {method:'POST',body:JSON.stringify({listingId:itemId,...extra})}));

test('Official direct and supplier-fulfilled checkout use main live Stripe with no Connect routing',async()=>{
  for(const drop of [false,true]){
    fixture();
    state.order.is_dropship=drop;
    const result=await checkout();
    assert.equal(result.status,200);
    assert.deepEqual(state.reservations,[{name:'reserve_official_live_checkout',args:{p_listing:itemId,p_user:'buyer-fixture'}}]);
    assert.deepEqual(state.liveModes,[true]);
    const [{payload,options}]=state.sessions;
    assert.deepEqual(payload.payment_intent_data,{metadata:{official_order_id:'order-fixture'}});
    assert.ok(!('customer' in payload));
    assert.deepEqual(payload.shipping_address_collection,{allowed_countries:['US']});
    assert.equal(payload.line_items[0].price_data.product_data.description,drop?'Ships from a supplier. Estimated to ship in 3–6 days.':undefined);
    assert.equal(options.idempotencyKey,'order-order-fixture');
    assert.deepEqual(state.bindings,[{stripe_session_id:'cs_live_fixture'}]);
  }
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
test('sold-out or supplier-ineligible reservations do not create a Stripe checkout session',async()=>{
  fixture();
  state.reserveError={code:'P0001',message:'Official Drops unavailable'};
  assert.equal((await checkout()).status,409);
  assert.equal(state.sessions.length,0);
});

test('quantity checkout reserves selected size atomically and uses server-priced Stripe line items',async()=>{
  fixture();
  Object.assign(state.order,{quantity:3,unit_price_cents:12300,amount_cents:36900});
  assert.equal((await checkout({quantity:3})).status,200);
  assert.deepEqual(state.reservations,[{name:'reserve_official_live_checkout',args:{p_listing:itemId,p_user:'buyer-fixture',p_quantity:3}}]);
  assert.equal(state.sessions[0].payload.line_items[0].quantity,3);
  assert.equal(state.sessions[0].payload.line_items[0].price_data.unit_amount,12300);
});
test('mismatched reservation math, sold-out size and non-Official quantity never open Stripe',async()=>{
  fixture();
  Object.assign(state.order,{quantity:2,unit_price_cents:10000,amount_cents:10000});
  assert.equal((await checkout({quantity:2})).status,500);
  assert.equal(state.sessions.length,0);
  fixture();
  state.reserveError={code:'P0001',message:'Not enough stock in this size'};
  assert.equal((await checkout({quantity:3})).status,409);
  assert.equal(state.sessions.length,0);
  fixture({is_official:false});
  assert.equal((await checkout({quantity:2})).status,409);
  assert.equal(state.reservations.length,0);
});
