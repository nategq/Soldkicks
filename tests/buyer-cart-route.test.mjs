import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const id1='11111111-1111-4111-8111-111111111111';
const id2='22222222-2222-4222-8222-222222222222';
const site='https://soldkicks.test';
const state={};
class RequestError extends Error{
 constructor(message,status=400){super(message);this.status=status;}
}
const scope=Symbol.for('soldkicks.buyer-cart-route.mocks');
globalThis[scope]={
 RequestError,
 account:async()=>({id:'buyer'}),
 endpoint:run=>async request=>{try{return Response.json(await run(request));}catch(error){return Response.json({error:error.message},{status:error.status??400});}},
 admin:()=>({from:()=>({select:()=>({in:async()=>({data:state.rows})})})}),
 requireListingTradeAccess:async(id,buyer)=>{state.trade.push([id,buyer]);},
 checkoutOne:async req=>{
   state.calls.push({url:req.url,origin:req.headers.get('origin'),body:await req.json()});
   return Response.json(state.checkoutResult??{url:'https://checkout.stripe.test/fixture',orderId:'order-fixture'},{status:state.checkoutStatus??200});
 },
};
const wires={
 '@/lib/shopping-bag':'export const maxBagQuantity=10000;',
 '@/lib/server':"export const {RequestError,account,endpoint,admin,requireListingTradeAccess}=globalThis[Symbol.for('soldkicks.buyer-cart-route.mocks')];",
 '@/app/api/checkout/route':"export const POST=globalThis[Symbol.for('soldkicks.buyer-cart-route.mocks')].checkoutOne;",
};
const hook=registerHooks({resolve(specifier,context,nextResolve){
 return specifier in wires?{shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(wires[specifier])}:nextResolve(specifier,context);
}});
let POST;
try{({POST}=await import('../src/app/api/cart/checkout/route.ts'));}finally{hook.deregister();}
const row=(id,override={})=>({id,seller_id:'official-owner',is_official:true,listing_type:'buy_now',status:'active',moderated_at:null,...override});
function fixture(rows){
 Object.assign(state,{rows,calls:[],trade:[],checkoutStatus:undefined,checkoutResult:undefined});
}
const submit=(items,origin=site)=>POST(new Request(site+'/api/cart/checkout',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({items})}));
const items=(...ids)=>ids.map(listingId=>({listingId,quantity:1}));

test('only a single active Official pair reaches the existing checkout route',async()=>{
 fixture([row(id1)]);
 const result=await submit(items(id1));
 assert.equal(result.status,200);
 assert.deepEqual(await result.json(),{url:'https://checkout.stripe.test/fixture',orderId:'order-fixture'});
 assert.deepEqual(state.calls,[{url:site+'/api/checkout',origin:site,body:{listingId:id1,fromCart:true}}]);
 assert.deepEqual(state.trade,[[id1,'buyer']]);
});

test('mixed stores, quantities, pending groups and unavailable rows never start any payment',async()=>{
 for(const [rows,submitted] of [
   [[row(id1),row(id2)],items(id1,id2)],
   [[row(id1)],[{listingId:id1,quantity:2}]],
   [[row(id1),row(id2,{seller_id:'another-store',is_official:false})],items(id1,id2)],
   [[row(id1,{seller_id:'another-store',is_official:false})],items(id1)],
   [[row(id1,{status:'sold'})],items(id1)],
   [[row(id1,{listing_type:'live_auction'})],items(id1)],
 ]){
   fixture(rows);
   assert.equal((await submit(submitted)).status,409);
   assert.deepEqual(state.calls,[]);
 }
});

test('rejects cross-origin and duplicated items, propagates canonical reservation errors',async()=>{
 fixture([row(id1)]);
 assert.equal((await submit(items(id1),'https://unrelated.test')).status,403);
 assert.equal((await submit(items(id1,id1))).status,400);
 assert.deepEqual(state.calls,[]);
 state.checkoutStatus=409;
 state.checkoutResult={error:'This pair is sold out.'};
 const res=await submit(items(id1));
 assert.equal(res.status,409);
 assert.deepEqual(await res.json(),{error:'This pair is sold out.'});
});
