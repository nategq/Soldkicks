import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const origin='https://soldkicks.test';
const seller={id:'seller-verified',user_metadata:{seller_entry:'buy-now-seller'},email_confirmed_at:'2026-12-13T00:00:00Z'};
const fixture=globalThis.__ordinarySellerEmailFixture={};
const modules={
  server:`const f=globalThis.__ordinarySellerEmailFixture;
  export const origin=()=>'${origin}';
  export const validRequestOrigin=request=>new URL(request.url).origin===origin();
  export const db=async()=>({auth:{verifyOtp:async ({type})=>{
    f.verifications.push(type);return {data:{session:f.session,user:f.user},error:f.error};
  }}});`,
  'auth-link-response':`export const linkHeaders={'Cache-Control':'private, no-store'};
  export const authRedirect=path=>new Response(null,{status:303,headers:{Location:'${origin}'+path}});
  export const finishEmailLink=async (auth,session,user,recovery)=>authRedirect(recovery?'/reset-password':'/auth/studio');`,
  'ordinary-buy-now-runtime':`export const ordinarySettings=()=>globalThis.__ordinarySellerEmailFixture.enabled?{}:null;`,
};
const hooks=registerHooks({resolve(spec,ctx,next){
  if(!spec.startsWith('@/lib/'))return next(spec,ctx);
  const name=spec.slice(6);
  if(Object.hasOwn(modules,name))return next('data:text/javascript,'+encodeURIComponent(modules[name]),ctx);
  return next(new URL('../src/lib/'+name+(name.endsWith('.mjs')?'':'.ts'),import.meta.url).href,ctx);
}});
const {GET,POST}=await import('../src/app/auth/email/route.ts');
hooks.deregister();

function setup(overrides={}){
  Object.assign(fixture,{enabled:true,error:null,user:seller,session:{user:seller},verifications:[],...overrides});
}
const redeem=(type,{header=origin,token='a'.repeat(56),entry='https://untrusted.test'}={})=>
  POST(new Request(origin+'/auth/email?entry='+encodeURIComponent(entry),{
    method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',origin:header},
    body:new URLSearchParams({type,token_hash:token,entry}),
  }));
const destination=async result=>(await result).headers.get('location');

test('opens fixed Buy Now setup only after successful ordinary seller email redemption',async()=>{
  setup();
  const page=await GET(new Request(origin+'/auth/email?type=signup'));
  assert.equal(page.status,200);
  assert.equal(fixture.verifications.length,0);
  assert.equal(await destination(redeem('signup')),origin+'/sell/ordinary');
  assert.deepEqual(fixture.verifications,['signup']);
});

test('wrong seller metadata, disabled mode, or identity mismatch keeps normal signup landing',async()=>{
  for(const overrides of [
    {enabled:false},
    {user:{...seller,user_metadata:{seller_entry:'//untrusted.test'}}},
    {user:{...seller,email_confirmed_at:null}},
    {session:{user:{id:'not-the-seller'}}},
  ]){
    setup(overrides);
    assert.equal(await destination(redeem('signup')),origin+'/auth/studio');
  }
});

test('general seller signup intent lands on the seller setup profile',async()=>{
  setup({user:{...seller,user_metadata:{signup_intent:'seller'}}});
  assert.equal(await destination(redeem('signup')),origin+'/profile?view=seller');
});

test('magic-link and recovery landings remain unchanged; invalid requests never redirect to seller',async()=>{
  setup();
  assert.equal(await destination(redeem('magiclink')),origin+'/auth/studio');
  assert.equal(await destination(redeem('recovery')),origin+'/reset-password');
  const before=fixture.verifications.length;
  assert.equal((await redeem('signup',{header:'https://untrusted.test'})).status,403);
  assert.equal(await destination(redeem('signup',{token:'invalid'})),origin+'/login?error=callback');
  assert.equal(fixture.verifications.length,before);
  setup({error:new Error('Expired')});
  assert.equal(await destination(redeem('signup')),origin+'/login?error=callback');
});
