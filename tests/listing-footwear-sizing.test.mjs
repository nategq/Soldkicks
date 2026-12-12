import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const actor='aa000000-1111-4111-8111-000000000001';
const item='bb000000-1111-4111-8111-000000000002';
const state=globalThis.__listingFootwearFixture={actor:{id:actor,seller_verified:true},writes:[],filters:[]};
const serverFixture='data:text/javascript,'+encodeURIComponent(`
  const state=globalThis.__listingFootwearFixture;
  export class RequestError extends Error {constructor(message,status){super(message);this.status=status;}}
  export const endpoint=fn=>async request=>{
    try{return Response.json(await fn(request));}
    catch(error){return Response.json({error:error.message},{status:error.status??400});}
  };
  export const viewer=async()=>state.actor;
  export const account=viewer;
  const query={
    insert(row){state.writes.push(row);return this;},
    update(row){state.writes.push(row);return this;},
    eq(key,value){state.filters.push([key,value]);return this;},
    select(){return this;},
    single(){return {data:{id:'<ITEM>'},error:null};},
    maybeSingle(){return this.single();},
  };
  export const db=()=>({from:()=>query});
  export const admin=()=>({
    from:()=>query,
    rpc:(name,args)=>{state.writes.push({name,...args});return {data:name==='adjust_seller_inventory_variant'?args.p_units:'<ITEM>',error:null};},
    storage:{from:()=>({
      exists:path=>{state.photoReads?.push(path);return {data:!state.photoMissing,error:null};},
      getPublicUrl:path=>({data:{publicUrl:'https://soldkicks.test/photo/'+path}}),
    })},
  });
`.replaceAll('<ITEM>',item));
const libRoot=new URL('../src/lib/',import.meta.url);
const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec==='@/lib/server')return next(serverFixture,ctx);
  if(spec.startsWith('@/lib/'))return next(new URL(spec.slice(6)+'.ts',libRoot).href,ctx);
  if(/^\.\/(market|listing-footwear-category|localized-footwear|footwear-sizing)$/.test(spec)&&ctx.parentURL?.startsWith(libRoot.href))return next(new URL(spec.slice(2)+'.ts',libRoot).href,ctx);
  return next(spec,ctx);
}});
let POST,PATCH,PUT;
try{({POST,PATCH,PUT}=await import('../src/app/api/listings/route.ts'));}
finally{hooks.deregister();}
const base={brand:'Nike',price_cents:12900,size_system:'US',us_size:9.5,main_color:'Black',
  condition:'Deadstock',box_status:'Not specified',listing_type:'buy_now'};
const create={...base,authenticity_attested:true,photos:[actor+'/photo.jpg']};
const request=(method,data)=>new Request('https://soldkicks.test/api/listings',{method,body:JSON.stringify(data)});

test('new sneaker keeps the exact labeled US number and selected women’s or men’s sizing',async()=>{
  for(const footwear_sizing of ['womens','mens']){
    const result=await POST(request('POST',{...create,footwear_sizing}));
    assert.equal(result.status,200);
    assert.equal(state.writes.at(-1).footwear_sizing,footwear_sizing);
    assert.equal(state.writes.at(-1).us_size,9.5);
  }
});
test('legacy request does not invent a sizing designation and invalid values do not write',async()=>{
  assert.equal((await POST(request('POST',create))).status,200);
  assert.ok(!Object.hasOwn(state.writes.at(-1),'footwear_sizing'));
  const before=state.writes.length;
  assert.equal((await POST(request('POST',{...create,footwear_sizing:'female'}))).status,400);
  assert.equal(state.writes.length,before);
});
test('editing a sneaker keeps the seller ownership restriction and preserves omitted values',async()=>{
  assert.equal((await PATCH(request('PATCH',{...base,id:item,footwear_sizing:'womens'}))).status,200);
  assert.equal(state.writes.at(-1).footwear_sizing,'womens');
  assert.deepEqual(state.filters.slice(-2),[['id',item],['seller_id',actor]]);
  assert.equal((await PATCH(request('PATCH',{...base,id:item}))).status,200);
  assert.ok(!Object.hasOwn(state.writes.at(-1),'footwear_sizing'));
});

test('supplier-backed sneaker sends the sizing label in the atomic listing RPC',async()=>{
  const result=await POST(request('POST',{...create,footwear_sizing:'womens',dropship:{
    supplier_name:'Fixture Supplier',supplier_url:'https://supplier.example',supplier_sku:'W-95',
    supplier_cost_cents:8900,shipping_min_days:2,shipping_max_days:5,
  }}));
  assert.equal(result.status,200);
  const mutation=state.writes.at(-1);
  assert.equal(mutation.name,'soldkicks_create_dropship_listing');
  assert.equal(mutation.p_item.footwear_sizing,'womens');
  assert.equal(mutation.p_item.us_size,9.5);
});

const groupedPayload={...create,footwear_sizing:'mens',variants:[
  {us_size:9.5,size_system:'US',footwear_sizing:'mens',price_cents:12900,available_units:2},
  {us_size:10,size_system:'US',footwear_sizing:'mens',price_cents:14000,available_units:1},
]};
test('grouped in-hand authoring keeps the verified seller, photo/authenticity contract and prevents supplier bypass',async()=>{
  Object.assign(process.env,{VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-smartscan-autoscan',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'});
  let before=state.writes.length;
  assert.equal((await POST(request('POST',{...groupedPayload,authenticity_attested:false}))).status,400);
  assert.equal((await POST(request('POST',{...groupedPayload,dropship:{
    supplier_name:'Fixture Supplier',supplier_url:'https://supplier.example',supplier_sku:'W-95',
    supplier_cost_cents:8900,shipping_min_days:2,shipping_max_days:5,
  }}))).status,400);
  assert.equal((await POST(request('POST',{...groupedPayload,photos:['foreign/photo.jpg']}))).status,400);
  assert.equal(state.writes.length,before);
  assert.equal((await POST(request('POST',groupedPayload))).status,200);
  const written=state.writes.at(-1);
  assert.equal(written.name,'create_seller_inventory_variants');
  assert.equal(written.p_seller,actor);
  assert.deepEqual(written.p_variants,groupedPayload.variants);
  assert.equal((await PUT(request('PUT',{id:item,available_units:0}))).status,200);
  assert.deepEqual(state.writes.at(-1),{name:'adjust_seller_inventory_variant',p_seller:actor,p_listing:item,p_units:0});
  state.actor={id:actor,seller_verified:false};
  assert.equal((await PUT(request('PUT',{id:item,available_units:2}))).status,403);
  assert.equal((await POST(request('POST',groupedPayload))).status,403);
  state.actor={id:actor,seller_verified:true};
  before=state.writes.length;
  process.env.VERCEL_ENV='production';
  assert.equal((await POST(request('POST',groupedPayload))).status,404);
  assert.equal((await PUT(request('PUT',{id:item,available_units:1}))).status,404);
  process.env.VERCEL_ENV='preview';
  process.env.NEXT_PUBLIC_SUPABASE_URL='https://aloahvgxogdhyflipppr.supabase.co';
  assert.equal((await POST(request('POST',groupedPayload))).status,404);
  assert.equal(state.writes.length,before);
});

test('explicit primary pilot queue sends only validated fields and owned raw photos to the delegated RPC',async()=>{
  const host='f15640dd-29a2-41d7-b095-53af68694072',merchant='9ed2292f-23c8-45e7-befd-1af15b9d43f6';
  const env={VERCEL_ENV:'production',STRIPE_MODE:'test',NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
    NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',SOLDKICKS_DIRECT_AUCTION_BROWSER_MODE:'pilot',
    SOLDKICKS_DIRECT_AUCTION_REAL_MONEY:'approved',SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'live',
    SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE:'drain',SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE:merchant,
    SOLDKICKS_DIRECT_AUCTION_BROADCAST_HOST_PROFILE:host,SOLDKICKS_DIRECT_AUCTION_APPROVED_ACCOUNT:'acct_1Uk6uMQ6vSdwFPCm',
    SOLDKICKS_DIRECT_AUCTION_BUYER_STRIPE_KEY:'rk_live_SYNTHETICONLYNOPROVIDER'};
  const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  const previousActor=state.actor;
  const pilot='data:text/javascript,'+encodeURIComponent(`
    export const approvedPilotCanQueue=async()=>false;
    export const approvedHostCanQueueForPilot=async user=>user.id==='${host}';
    export const queueHostInventoryForPilot=async (user,item)=>{
      globalThis.__listingFootwearFixture.writes.push({delegatedBy:user.id,item});return '${item}';
    };
  `);
  const hook=registerHooks({resolve(spec,ctx,next){
    return next(spec.endsWith('/soldkicks-live-direct-auction-browser-runtime')?pilot:spec,ctx);
  }});
  try{
    Object.assign(process.env,env);
    state.actor={id:host,seller_verified:true};
    const photos=[host+'/test-photo.jpg'];
    const before=state.writes.length;
    assert.equal((await POST(request('POST',{...create,photos,pilot_inventory:true}))).status,403);
    assert.equal((await POST(request('POST',{...create,photos:['someone-else/photo.jpg'],pilot_inventory:true,listing_type:'live_auction'}))).status,400);
    assert.equal(state.writes.length,before);
    assert.equal((await POST(request('POST',{...create,photos,pilot_inventory:true,listing_type:'live_auction'}))).status,200);
    const write=state.writes.at(-1);
    assert.equal(write.delegatedBy,host);
    assert.deepEqual(write.item.photos,photos);
    assert.equal(write.item.authenticity_attested,true);
    assert.deepEqual(Object.keys(write.item).sort(),[
      'authenticity_attested','box_status','brand','condition','description','footwear_category','footwear_sizing','main_color',
      'model_name','photos','price_cents','retail_price_cents','size_system','style_code_sku','us_size',
    ]);
    state.actor={id:actor,seller_verified:true};
    assert.equal((await POST(request('POST',{...create,pilot_inventory:true,listing_type:'live_auction'}))).status,403);
    assert.equal(state.writes.length,before+1);
  }finally{
    state.actor=previousActor;
    for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    hook.deregister();
  }
});

test('mounted creation keeps canonical scheduled values and checks Storage before schedule errors',async()=>{
  const before=state.writes.length;
  const timed={...create,listing_type:'timed_auction',duration_seconds:300,
    publish_at:'2026-01-01T00:00:00.000Z'};
  state.photoReads=[];
  try{
    state.photoMissing=true;
    let response=await POST(request('POST',timed));
    assert.equal(response.status,400);
    assert.equal((await response.json()).error,'A sneaker photo could not be verified');
    assert.deepEqual(state.photoReads,create.photos);
    state.photoMissing=false;
    response=await POST(request('POST',timed));
    assert.equal(response.status,400);
    assert.equal((await response.json()).error,'Choose a publish date and time in the future.');
    assert.equal(state.writes.length,before);

    const startsAt=new Date(Date.now()+3600000).toISOString();
    response=await POST(request('POST',{...timed,publish_at:startsAt}));
    assert.equal(response.status,200);
    assert.equal((await response.json()).scheduled,true);
    const saved=state.writes.at(-1);
    assert.equal(saved.listing_type,'timed_auction');
    assert.equal(saved.status,'active');
    assert.equal(saved.seller_id,actor);
    assert.equal(saved.storefront_starts_at,startsAt);
    assert.equal(saved.ends_at,new Date(Date.parse(startsAt)+300000).toISOString());
    assert.equal(saved.storefront_duration_seconds,300);
    assert.equal(saved.storefront_drop_notify_requested,true);
    assert.equal(saved.buy_now_cents,null);
  }finally{
    delete state.photoReads;
    delete state.photoMissing;
  }
});
