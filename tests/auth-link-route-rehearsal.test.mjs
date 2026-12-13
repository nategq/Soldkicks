import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const preview='https://soldkicks-route-fixture-extra-a4a9.vercel.app';
const canonical='https://staging.soldkicks.com';
const calls=[];
const response={data:{session:{access_token:'local-fixture'},user:{id:'fixture-buyer'}}};
const symbol=Symbol('local auth route fixture');
globalThis.__soldkicksAuthRouteFixture=symbol;
globalThis[symbol]={
  origin:()=>canonical,
  validRequestOrigin:request=>[preview,canonical].includes(request.headers.get('origin')),
  db:async()=>({auth:{
    exchangeCodeForSession:async code=>{calls.push(['pkce',code]);return response;},
    verifyOtp:async ({type})=>{calls.push(['email',type]);return response;},
  }}),
  cookies:()=>{throw new Error('Ordinary buyer sign-in must not set a recovery cookie');},
};
const providerModule='data:text/javascript,'+encodeURIComponent(
  'export const {origin,validRequestOrigin,db,cookies}=globalThis[globalThis.__soldkicksAuthRouteFixture];'
);
const hooks=registerHooks({resolve(s,c,n){
  if(s==='@/lib/server'||s==='next/headers')return {shortCircuit:true,url:providerModule};
  if(s.startsWith('@/lib/')){
    const file=s.slice('@/lib/'.length);
    return {shortCircuit:true,url:new URL('../src/lib/'+file+(file.endsWith('.mjs')?'':'.ts'),import.meta.url).href};
  }
  return n(s,c);
}});
let callback,email;
try{
  callback=await import('../src/app/auth/callback/route.ts');
  email=await import('../src/app/auth/email/route.ts');
}finally{hooks.deregister();}

const form=(host,origin)=>new Request(host+'/auth/email',{method:'POST',headers:{origin},
  body:new URLSearchParams({type:'magiclink',token_hash:'a'.repeat(56)})});

test('actual buyer callback and email redemption routes return to the exact Preview',async t=>{
  const env={VERCEL_ENV:'preview',VERCEL_URL:new URL(preview).host,NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'};
  for(const [k,v] of Object.entries(env)){
    const old=process.env[k];process.env[k]=v;
    t.after(()=>{if(old===undefined)delete process.env[k];else process.env[k]=old;});
  }
  const viaPkce=await callback.GET(new Request(preview+'/auth/callback?code=local-test'));
  const viaEmail=await email.POST(form(preview,preview));
  for(const result of [viaPkce,viaEmail]){
    assert.equal(result.status,303);
    assert.equal(result.headers.get('location'),preview+'/auth/studio');
    assert.equal(result.headers.get('cache-control'),'private, no-store');
  }
  assert.deepEqual(calls,[['pkce','local-test'],['email','magiclink']]);
  const invalid=await email.POST(form(preview,canonical));
  assert.equal(invalid.status,403);
  assert.equal(calls.length,2);
  const absent=await callback.GET(new Request(preview+'/auth/callback'));
  assert.equal(absent.headers.get('location'),preview+'/login?error=callback');
  assert.equal(calls.length,2);

  process.env.VERCEL_ENV='production';
  const unchanged=await callback.GET(new Request(canonical+'/auth/callback?code=local-test'));
  assert.equal(unchanged.headers.get('location'),canonical+'/auth/studio');
});
