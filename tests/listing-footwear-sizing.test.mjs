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
    rpc:(name,args)=>{state.writes.push({name,...args});return {data:'<ITEM>',error:null};},
    storage:{from:()=>({
      exists:()=>({data:true,error:null}),
      getPublicUrl:path=>({data:{publicUrl:'https://soldkicks.test/photo/'+path}}),
    })},
  });
`.replaceAll('<ITEM>',item));
const libRoot=new URL('../src/lib/',import.meta.url);
const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec==='@/lib/server')return next(serverFixture,ctx);
  if(spec.startsWith('@/lib/'))return next(new URL(spec.slice(6)+'.ts',libRoot).href,ctx);
  if(spec==='./market'&&ctx.parentURL?.startsWith(libRoot.href))return next(new URL('market.ts',libRoot).href,ctx);
  if(spec==='./footwear-sizing'&&ctx.parentURL?.startsWith(libRoot.href))return next(new URL('footwear-sizing.ts',libRoot).href,ctx);
  if(spec==='./listing-footwear-category'&&ctx.parentURL?.includes('/src/lib/'))return next('./listing-footwear-category.ts',ctx);
  if(spec==='./localized-footwear'&&ctx.parentURL?.includes('/src/lib/'))return next('./localized-footwear.ts',ctx);
  return next(spec,ctx);
}});
let POST,PATCH;
try{({POST,PATCH}=await import('../src/app/api/listings/route.ts'));}
finally{hooks.deregister();}
const base={brand:'Nike',price_cents:12900,size_system:'US',us_size:9.5,main_color:'Black',
  condition:'Deadstock',box_status:'Not specified',listing_type:'buy_now'};
const create={...base,authenticity_attested:true,photos:[actor+'/photo.jpg']};
const request=(method,data)=>new Request('https://soldkicks.test/api/listings',{method,body:JSON.stringify(data)});

test('new sneaker keeps the exact labeled US number and selected women’s or men’s sizing',async()=>{
  for(const footwear_sizing of ['womens','mens']){
    const result=await POST(request('POST',{...create,footwear_sizing,footwear_category:footwear_sizing==='womens'?'women':'men'}));
    assert.equal(result.status,200);
    assert.equal(state.writes.at(-1).footwear_sizing,footwear_sizing);
    assert.equal(state.writes.at(-1).footwear_category,footwear_sizing==='womens'?'women':'men');
    assert.equal(state.writes.at(-1).us_size,9.5);
  }
});
test('new requests require a category and invalid values do not write',async()=>{
  const before=state.writes.length;
  assert.equal((await POST(request('POST',create))).status,400);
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
  const result=await POST(request('POST',{...create,footwear_sizing:'womens',footwear_category:'women',dropship:{
    supplier_name:'Fixture Supplier',supplier_url:'https://supplier.example',supplier_sku:'W-95',
    supplier_cost_cents:8900,shipping_min_days:2,shipping_max_days:5,
  }}));
  assert.equal(result.status,200);
  const mutation=state.writes.at(-1);
  assert.equal(mutation.name,'soldkicks_create_dropship_listing');
  assert.equal(mutation.p_item.footwear_sizing,'womens');
  assert.equal(mutation.p_item.us_size,9.5);
});


test('Kids saves the exact grade-school size but refuses an adult label or out-of-range number',async()=>{
  assert.equal((await POST(request('POST',{...create,footwear_category:'kids',footwear_sizing:null,us_size:6.5}))).status,200);
  assert.equal(state.writes.at(-1).us_size,6.5);
  assert.equal(state.writes.at(-1).footwear_category,'kids');
  assert.equal(state.writes.at(-1).footwear_sizing,null);
  const before=state.writes.length;
  assert.equal((await POST(request('POST',{...create,footwear_category:'kids',footwear_sizing:'mens',us_size:6.5}))).status,400);
  assert.equal((await POST(request('POST',{...create,footwear_category:'kids',footwear_sizing:null,us_size:9.5}))).status,400);
  assert.equal(state.writes.length,before);
});
