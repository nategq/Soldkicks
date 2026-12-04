import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const actorId='aa000000-1111-4111-8111-000000000001';
const listingId='bb000000-1111-4111-8111-000000000002';
const moderator={id:actorId,email:'Admin@example.test',email_confirmed_at:'2026-01-01'};
const state=globalThis.__adminListingControlFixture={actor:moderator,calls:[],error:null};
const fixture='data:text/javascript,'+encodeURIComponent(`const state=globalThis.__adminListingControlFixture;
  export const viewer=async()=>state.actor;
  export const admin=()=>({rpc:(name,args)=>{state.calls.push([name,args]);return {data:{listingId:args.p_listing},error:state.error};}});
  export class RequestError extends Error {constructor(message,status){super(message);this.status=status;}}
  export const endpoint=fn=>async request=>{try{return Response.json(await fn(request));}catch(error){return Response.json({error:error.message},{status:error.status??400});}};`);
const hooks=registerHooks({resolve(spec,ctx,next){
  return next(spec==='@/lib/server'&&ctx.parentURL?.endsWith('/api/admin/listing-controls/route.ts')?fixture:spec,ctx);
}});
const {POST}=await import('../src/app/api/admin/listing-controls/route.ts');
hooks.deregister();
process.env.ADMIN_EMAIL='Admin@example.test';
const send=body=>POST(new Request('https://soldkicks.test/api/admin/listing-controls',{method:'POST',body:JSON.stringify(body)}));

test('card controls do not read or mutate on behalf of guests, non-admins, or unverified admins',async()=>{
  const n=state.calls.length;
  for(const actor of [null,{...moderator,email:'outsider@example.test'},{...moderator,email_confirmed_at:null}]){
    state.actor=actor;
    assert.equal((await send({action:'status',listingId})).status,403);
    assert.equal((await send({action:'end_bid',listingId,reason:'Close open bid'})).status,403);
  }
  state.actor=moderator;
  assert.equal(state.calls.length,n);
});

test('status, edit, and no-payment end use strict inputs and scoped authenticated RPCs',async()=>{
  const n=state.calls.length;
  for(const body of [
    {action:'end_bid',listingId,reason:'a'},
    {action:'end_bid',listingId,reason:'Close open bid',capture:true},
    {action:'end_bid',listingId,reason:'Close\nopen bid'},
    {action:'edit',listingId,reason:'Correct listing',revision:'bad',description:null},
    {action:'edit',listingId,reason:'Correct listing',revision:'1'.repeat(32),description:null,priceCents:12500.5},
  ])assert.equal((await send(body)).status,400);
  assert.equal(state.calls.length,n);
  const base={p_actor:actorId,p_admin_email:'admin@example.test',p_listing:listingId};
  const read=await send({action:'status',listingId});
  assert.equal(read.status,200);
  assert.equal(read.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(state.calls.at(-1),['admin_listing_control_state',base]);
  const edit=await send({action:'edit',listingId,reason:'Correct copy',revision:'1'.repeat(32),description:'Correct copy'});
  assert.equal(edit.status,200);
  assert.deepEqual(state.calls.at(-1),['admin_edit_listing',{...base,p_reason:'Correct copy',p_revision:'1'.repeat(32),p_description:'Correct copy',p_brand:null,p_model_name:null,p_price_cents:null}]);
  assert.equal((await send({action:'end_bid',listingId,reason:'Close open bid'})).status,200);
  assert.deepEqual(state.calls.at(-1),['admin_end_listing_bid',{...base,p_reason:'Close open bid'}]);
  state.error={code:'P0001',message:'Only an open bid can be ended here'};
  assert.equal((await send({action:'end_bid',listingId,reason:'Close open bid'})).status,409);
});
