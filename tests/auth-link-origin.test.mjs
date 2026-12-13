import assert from 'node:assert/strict';
import test from 'node:test';
import {authLinkOrigin} from '../src/lib/auth-link-origin.ts';

const app='https://staging.soldkicks.com';
const host='soldkicks-test-extra-a4a9.vercel.app';
const exact='https://'+host;
const env={VERCEL_ENV:'preview',VERCEL_URL:host,NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'};

test('protected Sandbox callbacks and form posts return to the deployment that set cookies',()=>{
  for(const path of ['/auth/callback','/auth/email']) {
    assert.equal(authLinkOrigin(exact+path,app,env),exact);
  }
});

test('other requests retain the configured canonical origin',()=>{
  for(const request of ['https://staging.soldkicks.com','https://soldkicks-other-extra-a4a9.vercel.app','http://'+host,exact+':444']) {
    assert.equal(authLinkOrigin(request+'/auth/email',app,env),app);
  }
  for(const settings of [{VERCEL_ENV:'production'},{VERCEL_ENV:'development'},{VERCEL_URL:undefined},
    {VERCEL_URL:host+'/foo'},{VERCEL_URL:'another-project.vercel.app'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}]) {
    assert.equal(authLinkOrigin(exact+'/auth/callback',app,{...env,...settings}),app);
  }
});

test('both email redemption routes use the same request-scoped origin and keep existing verification',async()=>{
  const {readFile}=await import('node:fs/promises');
  const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
  const callback=await read('src/app/auth/callback/route.ts');
  const email=await read('src/app/auth/email/route.ts');
  const response=await read('src/lib/auth-link-response.ts');
  assert.match(callback,/const base=emailLinkOrigin\(request\)/);
  assert.match(callback,/exchangeCodeForSession\(code\)/);
  assert.match(callback,/finishEmailLink\(auth,data\.session,data\.user,.*?,base\)/);
  assert.match(email,/!validRequestOrigin\(request\)\|\|request\.headers\.get\('origin'\)!==base/);
  assert.match(email,/verifyOtp\(\{type,token_hash:tokenHash\}\)/);
  assert.match(email,/finishEmailLink\(auth,data\.session,data\.user,type==='recovery',base\)/);
  assert.match(response,/Location:base\+path/);
  assert.match(response,/return authRedirect\(recoveryPath,base\)/);
});
