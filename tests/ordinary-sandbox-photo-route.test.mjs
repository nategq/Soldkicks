import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';

test('private photo HTTP route rejects production, foreign origin, non-image, and slots outside cap before writes; authenticated lookup is private',async t=>{
 const host='soldkicks-abc123def-extra-a4a9.vercel.app',origin='https://'+host;
 const actor='12345678-1234-4000-8000-123456789101',endpoint=origin+'/api/stripe/ordinary-seller-sandbox/photo';
 const img=Uint8Array.from([255,216,255,0,1,2,3,4,5,6,7,8,9,255,217]);
 const sym=Symbol.for('ordinary.sandbox.photo-test');
 const state={host,actor,enabled:false,user:false,lookups:0};
 globalThis[sym]=state;
 const wire=code=>({shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent('const s=globalThis[Symbol.for("ordinary.sandbox.photo-test")];'+code)});
 const hooks=registerHooks({resolve(specifier,context,next){
  if(specifier==='server-only')return wire('export {}');
  if(specifier==='@/lib/ordinary-sandbox-actor-session')return wire('export const ordinarySandboxRequestActorSession=()=>async()=>{s.lookups++;return s.user?{actor:s.actor,token:"fixture.cookie.token"}:null;};');
  if(specifier==='@/lib/ordinary-sandbox-actor-proof.mjs')return wire('export const ordinarySandboxActorProofAvailable=()=>s.enabled;');
  if(specifier==='@/lib/ordinary-sandbox-auth-origin.mjs')return wire('export const ordinarySandboxWorkspaceHost=()=>s.host;');
  if(specifier==='@/lib/ordinary-seller-sandbox-hosted.mjs')return wire('export const ordinaryPublicKey=()=>"sb_publishable_fixture";');
  return next(specifier,context);
 }});
 const before=process.env.SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION;
 try{
  process.env.SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION='enabled';
  const route=await import('../src/app/api/stripe/ordinary-seller-sandbox/photo/route.ts');
  const write=(slot='1',body=img,from=origin)=>route.POST(new Request(endpoint+'?slot='+slot,
   {method:'POST',headers:{origin:from,'content-type':'image/jpeg'},body}));
  const upstream=t.mock.method(globalThis,'fetch',(to,init)=>{
    assert.equal(init.headers.authorization,'Bearer fixture.cookie.token');
    assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
    if(init.method==='POST'){
     assert.equal(to,'https://uorfkmptxsgwdkezacyc.supabase.co/storage/v1/object/ordinary-seller-fixtures/'+actor+'/photo-1.jpg');
     assert.equal(init.headers['x-upsert'],'false');
     return Promise.resolve(new Response('{}',{status:200}));
    }
    assert.equal(to,'https://uorfkmptxsgwdkezacyc.supabase.co/storage/v1/object/authenticated/ordinary-seller-fixtures/'+actor+'/photo-1.jpg');
    return Promise.resolve(new Response(img,{headers:{'content-type':'image/jpeg'}}));
  });
  assert.equal((await write()).status,404);
  state.enabled=true;
  assert.equal((await write('9')).status,404);
  assert.equal((await write('1',img,'https://not-my-sandbox.test')).status,404);
  assert.equal(state.lookups,0);
  assert.equal((await write()).status,404);
  state.user=true;
  assert.equal((await write('1',new TextEncoder().encode('<script>'))).status,400);
  assert.equal(upstream.mock.callCount(),0);
  assert.equal((await write()).status,201);
  assert.equal((await route.GET(new Request(endpoint+'?file=../photo-1.jpg'))).status,404);
  const good=await route.GET(new Request(endpoint+'?file=photo-1.jpg',{headers:{'sec-fetch-site':'same-origin'}}));
  assert.equal(good.headers.get('Cache-Control'),'private, no-store');
  assert.equal(good.headers.get('X-Content-Type-Options'),'nosniff');
  assert.equal(good.headers.get('Content-Type'),'image/jpeg');
  assert.deepEqual(new Uint8Array(await good.arrayBuffer()),img);
  assert.equal(upstream.mock.callCount(),2);
 }finally{
  if(before===undefined)delete process.env.SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION;
  else process.env.SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION=before;
  hooks.deregister();delete globalThis[sym];
 }
});
