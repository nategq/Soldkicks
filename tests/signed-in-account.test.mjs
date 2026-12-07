import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {accountIdentity,privateAccountResponse} from '../src/lib/signed-in-account.ts';

const endpoint='https://soldkicks.example/api/profile/current-account';
const request=(path='',headers={})=>new Request(endpoint+path,{headers});
async function read(response,status,value){
  assert.equal(response.status,status);
  assert.match(response.headers.get('cache-control'),/private.*no-store/);
  assert.match(response.headers.get('vary'),/Cookie/);
  assert.deepEqual(await response.json(),{account:value});
}

test('only the server-authenticated actor appears; query overrides and private metadata are ignored',async()=>{
  const a={email:'first@example.test',email_confirmed_at:'2026-12-07',id:'private-1',app_metadata:{email:'spoof@example.test'}};
  const b={email:'second@example.test',email_confirmed_at:null,id:'private-2',user_metadata:{email_verified:true}};
  await read(await privateAccountResponse(request('?user=private-2&email=third@example.test'),async()=>a),200,
    {email:a.email,verified:true});
  await read(await privateAccountResponse(request(),async()=>b),200,{email:b.email,verified:false});
  assert.equal(accountIdentity({app_metadata:{email:'spoof@example.test'}}),null);
});

test('guest, cross-origin and auth-read errors never return identity or shared cacheable responses',async()=>{
  await read(await privateAccountResponse(request(),async()=>null),401,null);
  await read(await privateAccountResponse(request('',{'Sec-Fetch-Site':'cross-site'}),async()=>assert.fail()),403,null);
  await read(await privateAccountResponse(request('',{Origin:'https://other.example.test'}),async()=>assert.fail()),403,null);
  await read(await privateAccountResponse(request('',{'Sec-Fetch-Site':'same-origin'}),async()=>assert.fail()),503,null);
});

test('public shell supplies only signed-in boolean; dropdown privately fetches only while opened',()=>{
  const source=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
  assert.match(source('src/app/layout.tsx'),/<SiteNavigation signedIn=\{Boolean\(user\)\}/);
  assert.doesNotMatch(source('src/app/layout.tsx'),/<SiteNavigation[^>]*email/i);
  const nav=source('src/components/SiteNavigation.tsx');
  assert.match(nav,/open===key[\s\S]*key==='profile'&&signedIn&&<PrivateAccountMenuIdentity/);
  assert.match(nav,/<SignOut switchAccount\/><SignOut\/>/);
  const menu=source('src/components/PrivateAccountMenuIdentity.tsx');
  assert.match(menu,/credentials:'same-origin',cache:'no-store'/);
  assert.match(menu,/pagehide/);
  assert.match(menu,/\.abort\(\)/);
  assert.doesNotMatch(menu,/localStorage|sessionStorage/);
  assert.match(source('src/app/api/profile/current-account/route.ts'),/privateAccountResponse\(request,viewer\)/);
});

test('authenticated pages render the current viewer, not target profiles or Stripe email',()=>{
  const source=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
  for(const path of ['profile','sell','admin']){
    const page=source('src/app/'+path+'/page.tsx');
    assert.match(page,/await viewer\(\)[\s\S]*SignedInAccountLabel account=\{accountIdentity\(user\)\}/);
  }
  const profile=source('src/app/profile/page.tsx');
  assert.match(profile,/<h2>Account Settings<\/h2>[\s\S]*<SignedInAccountLabel account=\{accountIdentity\(user\)\}\/>\s*<SignOut switchAccount\/>/);
  assert.match(source('src/app/profile/stripe-seller-pilot/page.tsx'),
    /liveSellerPilotEntryAllowed\(process.env,actor\)[\s\S]*SignedInAccountLabel account=\{accountIdentity\(actor\)\}/);
  assert.match(source('src/proxy.ts'),/privateRoute\|\|qaRoute\) result.headers.set\('Cache-Control','private, no-store'\)/);
});

test('the established switch flow signs out locally before hard navigation to fixed login',()=>{
  const source=readFileSync(new URL('../src/components/SignOut.tsx',import.meta.url),'utf8');
  assert.match(source,/signOut\(\{scope:'local'\}\)[\s\S]*if\(error\)throw error;[\s\S]*location.replace\(new URL\(switchAccount\?'\/login':'\/'/);
  assert.match(source,/if\(session\)\{setNote\(/);
});

test('the actual route returns signed-in identities in sequence without sharing a guest response',async()=>{
  const {default:ts}=await import('typescript');
  const source=readFileSync(new URL('../src/app/api/profile/current-account/route.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  let current=null;
  const fixture={exports:{}};
  const imports={'@/lib/server':{viewer:async()=>current},'@/lib/signed-in-account':{privateAccountResponse}};
  new Function('module','exports','require',compiled)(fixture,fixture.exports,(id)=>imports[id]);
  const currentRoute=fixture.exports.GET;
  await read(await currentRoute(request()),401,null);
  current={email:'a@example.test',email_confirmed_at:'2026-12-07'};
  await read(await currentRoute(request()),200,{email:current.email,verified:true});
  current={email:'b@example.test',email_confirmed_at:null};
  await read(await currentRoute(request()),200,{email:current.email,verified:false});
  current=null;
  await read(await currentRoute(request()),401,null);
});
