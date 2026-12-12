import assert from 'node:assert/strict';
import test from 'node:test';
import {ordinarySandboxAuthOrigin} from '../src/lib/ordinary-sandbox-auth-origin.mjs';
const host='soldkicks-p8c25v5hn-extra-a4a9.vercel.app',origin='https://'+host;
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-ordinary-sandbox-enrollment',VERCEL_GIT_REPO_OWNER:'nategq',
 VERCEL_GIT_REPO_SLUG:'Soldkicks',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA:'a'.repeat(40),
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',STRIPE_MODE:'test',VERCEL_URL:host,
 NEXT_PUBLIC_APP_URL:'https://soldkicks.com'};
test('ordinary sandbox signup callbacks stop on wrong host/role/project/ref and use only the attested regenerated Preview origin',()=>{
 const callback=new Request(origin+'/auth/callback?code=synthetic');
 assert.equal(ordinarySandboxAuthOrigin(callback,env),origin);
 assert.equal(ordinarySandboxAuthOrigin(new Request(origin+'/auth/email?type=signup'),env),origin);
 assert.equal(ordinarySandboxAuthOrigin(new Request(origin+'/auth/email',{method:'POST',headers:{origin}}),env),origin);
 assert.equal(ordinarySandboxAuthOrigin(new Request(origin+'/auth/email',{method:'POST'}),env),null);
 assert.equal(ordinarySandboxAuthOrigin(new Request(origin+'/auth/email',{method:'POST',headers:{origin:'https://soldkicks.com'}}),env),null);
 assert.equal(ordinarySandboxAuthOrigin(new Request('https://lookalike.test/auth/callback',{headers:{host}}),env),null);
 assert.equal(ordinarySandboxAuthOrigin(callback,{...env,VERCEL_GIT_REPO_OWNER:'someone-else'}),null);
 assert.equal(ordinarySandboxAuthOrigin(callback,{...env,SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA:'b'.repeat(40)}),null);
 assert.equal(ordinarySandboxAuthOrigin(callback,{...env,NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}),null);
 assert.equal(ordinarySandboxAuthOrigin(callback,{...env,VERCEL_ENV:'production'}),undefined);
 assert.equal(ordinarySandboxAuthOrigin(callback,{...env,VERCEL_GIT_COMMIT_REF:'different-preview'}),undefined);
 const regenerated='soldkicks-a1b2c3d4e-extra-a4a9.vercel.app';
 assert.equal(ordinarySandboxAuthOrigin(new Request('https://'+regenerated+'/auth/callback'),{...env,VERCEL_URL:regenerated}),'https://'+regenerated);
});