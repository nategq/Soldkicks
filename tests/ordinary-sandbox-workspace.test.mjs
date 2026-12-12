import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {ordinarySandboxWorkspaceHost} from '../src/lib/ordinary-sandbox-auth-origin.mjs';

const host='soldkicks-abc123def-extra-a4a9.vercel.app',actor='52345678-1234-4000-8000-123456789101';
const user={id:actor,email_confirmed_at:'2026-12-12T03:45:00Z',is_anonymous:false};
const env={VERCEL_ENV:'preview',STRIPE_MODE:'test',VERCEL_URL:host,VERCEL_GIT_REPO_OWNER:'nategq',VERCEL_GIT_REPO_SLUG:'Soldkicks',
 VERCEL_GIT_COMMIT_REF:'soldkicks-ordinary-sandbox-enrollment',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
 SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA:'a'.repeat(40),NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
 SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID:actor};
test('private no-payment workspace requires exact generated protected project, reviewed SHA and authenticated designated owner',()=>{
 assert.equal(ordinarySandboxWorkspaceHost(user,env),host);
 for(const rejected of [null,{...user,id:'52345678-1234-4000-8000-123456789102'},{...user,is_anonymous:true},{...user,email_confirmed_at:null}])
   assert.equal(ordinarySandboxWorkspaceHost(rejected,env),null);
 for(const delta of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'other'},{VERCEL_GIT_REPO_OWNER:'other'},
  {SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA:'b'.repeat(40)},{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
  {VERCEL_URL:host+'.elsewhere.test'},{STRIPE_MODE:'live'},{SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID:undefined}])
   assert.equal(ordinarySandboxWorkspaceHost(user,{...env,...delta}),null);
});
test('designated branches precede legacy data and payment inbox; other routes retain existing controls',()=>{
 const code=path=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
 const entry=code('lib/ordinary-seller-sandbox-entry.ts');
 assert.match(entry,/\(await headers\(\)\)\.get\('host'\)===host/);
 const legacy=[
  ['app/profile/page.tsx','buyerDashboardPreview();'],['app/sell/page.tsx','sellerDashboardAccess(client'],
  ['app/sell/studio/page.tsx','await syncSeller()'],['app/sell/post/page.tsx','await syncSeller()'],
  ['app/sellers/[id]/SellerStorefront.tsx','const client=await db()'],
 ];
 for(const [path,marker] of legacy){
   const route=code(path),isolation=route.indexOf('await isOrdinarySandboxWorkspaceActor('),legacyStart=route.indexOf(marker);
   assert.ok(isolation>0&&legacyStart>isolation,path);
 }
 assert.match(code('app/profile/page.tsx'),/<StorefrontPreviewInbox\/>/);
 const shell=code('app/sell/ordinary-sandbox/Workspace.tsx');
 assert.doesNotMatch(shell,/StorefrontPreviewInbox|\/api\/storefront-settlement|payment_method|checkoutUrl|syncSeller/);
 assert.match(shell,/Seller verification is unconfirmed/);
});
