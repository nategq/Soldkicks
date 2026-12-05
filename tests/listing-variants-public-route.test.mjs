import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const id='11111111-1111-4111-8111-111111111111';
const other='22222222-2222-4222-8222-222222222222';
const group='ffff1111-1111-4111-8111-111111111111';
const symbol=Symbol.for('soldkicks.variant-read');
const base={listing_id:id,listing_group_id:group,us_size:9,size_system:'US',footwear_sizing:'mens',price_cents:10000,available_units:2};
const state={calls:0};
globalThis[symbol]={
  RequestError:class extends Error{constructor(message,status){super(message);this.status=status;}},
  endpoint:(handler,publicRead)=>async request=>{
    assert.equal(publicRead,true);
    try{return Response.json(await handler(request));}catch(error){return Response.json({error:error.message},{status:error.status??400});}
  },
  admin:()=>({rpc:(name,args)=>{
    state.calls++;assert.equal(name,'get_listing_variant_options');assert.deepEqual(args,{p_listing:id});
    return {data:[base,{...base,listing_id:other,us_size:10,available_units:0}]};
  }}),
};
const fake='data:text/javascript,'+encodeURIComponent("export const {RequestError,endpoint,admin}=globalThis[Symbol.for('soldkicks.variant-read')];");
const root=new URL('../src/lib/',import.meta.url);
const hook=registerHooks({resolve(spec,context,next){
  if(spec==='@/lib/server')return next(fake,context);
  if(spec.startsWith('@/lib/'))return next(new URL(spec.slice(6)+'.ts',root).href,context);
  return next(spec,context);
}});
let GET;
try{({GET}=await import('../src/app/api/listings/variants/route.ts'));}finally{hook.deregister();}
const req=(selected=group)=>new Request('https://soldkicks-test.vercel.app/api/listings/variants?listing='+id+'&group='+selected);
const preview={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-smartscan-autoscan',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'};
test('guest size endpoint returns only in-stock public siblings in the requested group',async()=>{
  Object.assign(process.env,preview);
  const response=await GET(req());
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{options:[base]});
  assert.deepEqual(await (await GET(req(other))).json(),{options:[]});
});
test('wrong database, branch, production or preview kill switch stops before a private RPC',async()=>{
  const used=state.calls;
  for(const change of [
    {VERCEL_ENV:'production'},
    {VERCEL_GIT_COMMIT_REF:'unrelated'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
    {LISTING_VARIANTS_PREVIEW_DISABLED:'true'},
  ]){
    Object.assign(process.env,preview,change);
    assert.equal((await GET(req())).status,404);
  }
  assert.equal(state.calls,used);
});
