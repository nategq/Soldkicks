import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const seller='aa000000-1111-4111-8111-000000000001';
const id='bb000000-1111-4111-8111-000000000002';
const fixture=globalThis.__variantSellerRouteFixture={calls:[],actor:{id:seller,seller_verified:true},failCode:null};
const sandbox='data:text/javascript,'+encodeURIComponent(`
  const state=globalThis.__variantSellerRouteFixture;
  export class RequestError extends Error {constructor(message,status){super(message);this.status=status;}}
  export const endpoint=fn=>async request=>{try{return Response.json(await fn(request));}catch(error){return Response.json({error:error.message},{status:error.status??400});}};
  export const account=async()=>state.actor;
  export const viewer=async()=>state.actor;
  export const admin=()=>({rpc:async(name,args)=>{
    state.calls.push([name,args]);
    if(state.failCode)return {data:null,error:{code:state.failCode}};
    return {data:name==='adjust_seller_inventory_variant'?args.p_units:'bb000000-1111-4111-8111-000000000002',error:null};
  }, storage:{from:()=>({exists:async()=>({data:true}),getPublicUrl:path=>({data:{publicUrl:'https://example.test/'+path}})})}});
  export function db(){throw new Error('Regular database unexpectedly called');}
`);
const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec==='@/lib/server')return next(sandbox,ctx);
  if(spec.startsWith('@/lib/'))return next(new URL('../src/'+spec.slice(2)+'.ts',import.meta.url).href,ctx);
  if(spec==='./footwear-sizing'&&ctx.parentURL?.includes('/src/lib/'))return next('./footwear-sizing.ts',ctx);
  if(spec==='./market'&&ctx.parentURL?.includes('/src/lib/'))return next('./market.ts',ctx);
  if(spec==='./listing-footwear-category'&&ctx.parentURL?.includes('/src/lib/'))return next('./listing-footwear-category.ts',ctx);
  if(spec==='./localized-footwear'&&ctx.parentURL?.includes('/src/lib/'))return next('./localized-footwear.ts',ctx);
  return next(spec,ctx);
}});
const {POST,PUT}=await import('../src/app/api/listings/route.ts');
hooks.deregister();

const call=(fn,body)=>fn(new Request('https://soldkicks.test/api/listings',{method:fn===POST?'POST':'PUT',body:JSON.stringify(body)}));
const variant=(size,cents,qty,footwear='mens',system='US')=>({us_size:size,price_cents:cents,available_units:qty,footwear_sizing:footwear,size_system:system});
const post={
  brand:'Nike',model_name:'Black Example',style_code_sku:'TEST-102',us_size:10,size_system:'US',
  listing_type:'buy_now',footwear_sizing:'mens',footwear_category:'men',condition:'Deadstock',main_color:'Black',price_cents:10000,
  variants:[variant(10,10000,3),variant(10,12000,2,'womens'),variant(42.5,13500,1,'womens','EU')],photos:[seller+'/example.jpg'],authenticity_attested:true,
};

test('seller route keeps staged inventory disabled before rollout, with no legacy insert',async()=>{
  delete process.env.LISTING_VARIANTS_ENABLED;
  assert.equal((await call(POST,post)).status,503);
  assert.equal((await call(PUT,{id,available_units:0})).status,503);
  assert.equal(fixture.calls.length,0);
});

test('seller route scopes all variants to verified seller and one atomic RPC',async()=>{
  process.env.LISTING_VARIANTS_ENABLED='true';
  const count=fixture.calls.length;
  fixture.actor.seller_verified=false;
  assert.equal((await call(POST,post)).status,403);
  fixture.actor.seller_verified=true;
  for(const tamper of [
    {variants:[variant(9,10000,1)]},
    {variants:[variant(10,10000,1,'womens')]},
    {variants:[variant(10,10000,1),variant(10,11000,1)]},
    {variants:[variant(10,10000,0)]},
    {listing_type:'timed_auction',duration_seconds:60},
  ])assert.equal((await call(POST,{...post,...tamper})).status,400);
  assert.equal(fixture.calls.length,count);
  const result=await call(POST,post);
  assert.equal(result.status,200);
  assert.equal((await result.json()).id,id);
  const [name,args]=fixture.calls.at(-1);
  assert.equal(name,'create_seller_inventory_variants');
  assert.equal(args.p_seller,seller);
  assert.equal(args.p_item.seller_id,seller);
  assert.deepEqual(args.p_variants,post.variants);
});

test('seller can set exact size stock to zero; migration absence and unowned sizes fail closed',async()=>{
  process.env.LISTING_VARIANTS_ENABLED='true';
  const count=fixture.calls.length;
  assert.equal((await call(PUT,{id,available_units:2.1})).status,400);
  assert.equal((await call(PUT,{id,available_units:2,p_seller:'foreign'})).status,400);
  assert.equal(fixture.calls.length,count);
  const result=await call(PUT,{id,available_units:0});
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{id,available_units:0});
  assert.deepEqual(fixture.calls.at(-1),['adjust_seller_inventory_variant',{p_seller:seller,p_listing:id,p_units:0}]);
  fixture.failCode='P0001';
  assert.equal((await call(PUT,{id,available_units:2})).status,409);
  fixture.failCode='PGRST202';
  assert.equal((await call(POST,post)).status,503);
  assert.equal((await call(PUT,{id,available_units:2})).status,503);
  fixture.failCode=null;
});
