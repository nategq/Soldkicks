import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {requiresMarketplaceTradeAccess,requiresMarketplaceWriteAccess} from '../src/lib/marketplace-access-policy.ts';

const actorId='aa000000-1111-4111-8111-000000000001';
const roomId='bb000000-1111-4111-8111-000000000002';
const targetId='cc000000-1111-4111-8111-000000000003';
const state=globalThis.__marketplaceModerationTest={actor:{id:actorId,email:'admin@example.test',email_confirmed_at:'2026-01-01'},calls:[]};
const encode=s=>'data:text/javascript,'+encodeURIComponent(s);
const symbols={
  '@/lib/server':encode(`const s=globalThis.__marketplaceModerationTest; export const viewer=async()=>s.actor;
    export class RequestError extends Error { constructor(message,status){super(message);this.status=status;} }
    export const endpoint=fn=>async request=>{try{return Response.json(await fn(request));}catch(error){return Response.json({error:error.message},{status:error.status??400});}};`),
  '@/lib/admin-moderation-reads':encode(`const s=globalThis.__marketplaceModerationTest;
    const list=(name,args)=>{s.calls.push([name,args]);return {items:[],next:null};};
    export const adminModerationRoomPage=(...args)=>list('rooms',args);
    export const adminModerationChatPage=(...args)=>list('chat',args);
    export const adminModerationListingsPage=(...args)=>list('listings',args);`),
  '@/lib/marketplace-moderation':encode(`const s=globalThis.__marketplaceModerationTest;
    export const applyMarketplaceModeration=(actor,input)=>{s.calls.push([actor.id,input]);return {auditId:'fixture',roomResults:[]};};
    export const applyTimedMarketplaceRestriction=(actor,input)=>{s.calls.push([actor.id,input]);return {auditId:'timed',active:true,roomResults:[]};};`),
  '@/lib/admin-live-warning':encode(`export const postOfficialLiveWarning=input=>{globalThis.__marketplaceModerationTest.calls.push(input);return {warningId:'warning-fixture'};};`),
  '@/lib/moderation-notice-policy':new URL('../src/lib/moderation-notice-policy.ts',import.meta.url).href,
  '@/lib/listing-moderation':encode(`const s=globalThis.__marketplaceModerationTest;
    export const moderateListingTakedown=input=>{s.calls.push(input);return {listingId:input.listingId,alreadyHidden:false,roomId:null};};`),
};
const hooks=registerHooks({resolve(spec,ctx,next){
  return next(ctx.parentURL?.endsWith('/api/admin/moderation/route.ts')&&spec in symbols?symbols[spec]:spec,ctx);
}});
const {POST}=await import('../src/app/api/admin/moderation/route.ts');
hooks.deregister();
process.env.ADMIN_EMAIL='admin@example.test';
const send=body=>POST(new Request('https://soldkicks.test/api/admin/moderation',{method:'POST',body:JSON.stringify(body)}));

test('moderation refuses anonymous, unverified and ordinary users before reading or writing',async()=>{
  const admin=state.actor;const n=state.calls.length;
  for(const actor of [null,{...admin,email:'fake@example.test'},{...admin,email_confirmed_at:null}]){
    state.actor=actor;
    assert.equal((await send({action:'rooms'})).status,403);
    assert.equal((await send({action:'remove_listing',listingId:targetId,reason:'Non-sneaker'})).status,403);
  }
  assert.equal(state.calls.length,n);
  state.actor=admin;
});

test('reason, self-moderation and bigint validation fail closed; safe admin writes preserve explicit scope',async()=>{
  const n=state.calls.length;
  assert.equal((await send({action:'ban_user',userId:actorId,reason:'Rule violation'})).status,409);
  assert.equal((await send({action:'end_room',roomId,reason:'ab'})).status,400);
  assert.equal((await send({action:'delete_chat',roomId,messageId:'9223372036854775808',reason:'Violation'})).status,400);
  assert.equal(state.calls.length,n);
  const r=await send({action:'delete_chat',roomId,messageId:'9223372036854775807',reason:'Rule violation'});
  assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');
  assert.equal(state.calls.at(-1)[1].messageId,'9223372036854775807');
  await send({action:'remove_listing',listingId:targetId,reason:'Non-sneaker'});
  assert.deepEqual(state.calls.at(-1),{actor:state.actor,listingId:targetId,reason:'Non-sneaker'});
});

test('marketplace bans stop commerce and live messages but do not block history and refund reads',()=>{
  for(const path of ['/api/checkout','/api/bids','/api/listings/relist','/api/listing-bid-inquiries','/api/rooms'])
    assert.equal(requiresMarketplaceWriteAccess('POST',path),true);
  for(const path of ['/api/orders','/api/refund-review','/api/admin/moderation','/api/checkout-fake'])
    assert.equal(requiresMarketplaceWriteAccess('POST',path),false);
  assert.equal(requiresMarketplaceWriteAccess('GET','/api/listing-bid-inquiries'),false);
});

test('timed restrictions enforce allowed scopes and durations and cannot target the admin; warnings keep a private reason',async()=>{
  const n=state.calls.length;
  const timed={action:'set_restriction',userId:targetId,restriction:'trade',duration:'24h',reason:'Rule violation'};
  for(const invalid of [{...timed,duration:'25h'},{...timed,restriction:'stripe'},{...timed,until:'2099-01-01'}])
    assert.equal((await send(invalid)).status,400);
  assert.equal((await send({...timed,userId:actorId})).status,409);
  assert.equal((await send({action:'warn_live',roomId,warningAudience:'everyone',reason:'Test warning'})).status,400);
  assert.equal(state.calls.length,n);
  assert.equal((await send(timed)).status,200);
  assert.equal(state.calls.at(-1)[1].duration,'24h');
  assert.equal((await send({action:'warn_live',roomId,warningAudience:'host',reason:'Private warning'})).status,200);
  assert.deepEqual(state.calls.at(-1),{actor:state.actor,roomId,audience:'host',reason:'Private warning'});
  assert.equal(requiresMarketplaceTradeAccess('POST','/api/listings/relist'),true);
  assert.equal(requiresMarketplaceTradeAccess('POST','/api/checkout'),false);
});
