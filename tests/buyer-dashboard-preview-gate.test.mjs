import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkoutRoute} from '../src/lib/official-checkout-policy.ts';
import {stripeApiKey,stripeWebhookSecrets} from '../src/lib/stripe-environment.ts';
import {independentSellerOnboardingEnabled} from '../src/lib/seller-country.ts';

const app=fileURLToPath(new URL('../scripts/official-auction-sandbox-connection.mjs',import.meta.url));
const sandboxRef='uorfkmptxsgwdkezacyc';
const preview={
  VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-category-preview',STRIPE_MODE:'test',
  BUYER_DASHBOARD_SANDBOX_ONLY:'enabled',OFFICIAL_AUCTION_SANDBOX:'disabled',
  OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:sandboxRef,NEXT_PUBLIC_SUPABASE_URL:'https://'+sandboxRef+'.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY:'sb_publishable_fixture',SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture',
};
const fakeFetch='data:text/javascript,'+encodeURIComponent(`
globalThis.fetch=async (href,options)=>{
  if(options.method!=='GET')throw new Error('mutating request');
  const url=new URL(href);
  console.log('MOCK request '+url.host);
  if(url.hostname===${JSON.stringify(sandboxRef+'.supabase.co')}&&!process.env.FAKE_SUPABASE_DOWN)return Response.json([]);
  if(url.pathname==='/v1/account')return Response.json({id:'acct_SandboxFixture'});
  if(url.pathname==='/v1/balance')return Response.json({livemode:false});
  return Response.json(null,{status:403});
}`);
const run=overrides=>spawnSync(process.execPath,['--import',fakeFetch,app],{env:{...preview,...overrides},encoding:'utf8'});

test('dashboard-only Preview checks its own Supabase without querying Stripe',()=>{
  const r=run({});
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/PASS Buyer Dashboard Supabase Sandbox connection/);
  assert.equal(r.stdout.match(/MOCK request/g)?.length,2);
  assert.doesNotMatch(r.stdout,/api\.stripe\.com|sb_secret|sb_publishable/);
});

test('payments, wrong branch/database, or credentials fail before provider requests',()=>{
  for(const env of [
    {VERCEL_GIT_COMMIT_REF:'other'},
    {OFFICIAL_AUCTION_SANDBOX_DATABASE_REF:'aloahvgxogdhyflipppr'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
    {STRIPE_MODE:'live'},
    {NEXT_PUBLIC_SUPABASE_ANON_KEY:'bad'},
    {SUPABASE_SERVICE_ROLE_KEY:'bad'},
    {OFFICIAL_AUCTION_SANDBOX:'enabled'},
    {OFFICIAL_AUCTION_SANDBOX_SMOKE_CONFIRM:'synthetic-fixtures-only'},
    {OFFICIAL_AUCTION_SANDBOX_WORKER_KEY:'synthetic-worker-key'},
    {OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_test_123456789'},
    {STRIPE_SECRET_KEY:'sk_test_fixture'},
    {STRIPE_LIVE_SECRET_KEY:'sk_live_fixture'},
    {OFFICIAL_CHECKOUT_ENABLED:'true'},
    {OFFICIAL_LIVE_CHECKOUT_ENABLED:'true'},
    {LIVE_AUCTION_AUTOPAY_ENABLED:'true'},
    {STOREFRONT_SETTLEMENT_PREVIEW_ENABLED:'true'},
    {MARKETPLACE_PREVIEW_TRANSFERS:'enabled'},
  ]){
    const r=run(env);
    assert.equal(r.status,1,JSON.stringify(Object.keys(env)));
    assert.match(r.stderr,/Buyer Dashboard Sandbox blocked/);
    assert.equal(r.stdout,'');
  }
});

test('dashboard requires healthy Supabase and logs no credential information',()=>{
  const r=run({FAKE_SUPABASE_DOWN:'true'});
  assert.equal(r.status,1);
  assert.match(r.stderr,/FAIL Buyer Dashboard Supabase Sandbox connection/);
  assert.doesNotMatch(r.stderr,/sb_secret|sb_publishable/);
});

test('existing auction QA still checks the Stripe sandbox, and production preflight stays unchanged',()=>{
  const env={BUYER_DASHBOARD_SANDBOX_ONLY:'',OFFICIAL_AUCTION_SANDBOX:'enabled',
    VERCEL_GIT_COMMIT_REF:'soldkicks-official-auctions-sandbox-foundation',
    OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY:'sk_test_123456789',
    OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM:'acct_SandboxFixture'};
  const legacy=run(env);
  assert.equal(legacy.status,0,legacy.stderr);
  assert.match(legacy.stdout,/PASS Stripe Sandbox connection/);
  assert.equal(legacy.stdout.match(/MOCK request/g)?.length,4);
  const production=run({VERCEL_ENV:'production',OFFICIAL_LIVE_CHECKOUT_ENABLED:'true'});
  assert.equal(production.status,0,production.stderr);
  assert.equal(production.stdout,'');
  assert.equal(checkoutRoute({VERCEL_ENV:'production',STRIPE_MODE:'test',OFFICIAL_LIVE_CHECKOUT_ENABLED:'true',BUYER_DASHBOARD_SANDBOX_ONLY:'enabled'},
    {is_official:true,listing_type:'buy_now'}),'official-live');
});

test('dashboard-only runtime disables independent/official checkout and Connect and refuses Stripe keys',()=>{
  assert.equal(checkoutRoute(preview,{is_official:false,listing_type:'buy_now'}),'preview');
  assert.equal(checkoutRoute(preview,{is_official:true,listing_type:'buy_now'}),'preview');
  assert.equal(independentSellerOnboardingEnabled(preview),false);
  assert.throws(()=>stripeApiKey({...preview,STRIPE_SECRET_KEY:'sk_test_fixture'}),/Stripe is disabled/);
  assert.deepEqual(stripeWebhookSecrets({...preview,STRIPE_WEBHOOK_SECRET:'whsec_fixture'}),[]);
  assert.equal(stripeApiKey({...preview,BUYER_DASHBOARD_SANDBOX_ONLY:'',STRIPE_SECRET_KEY:'sk_test_fixture'}),'sk_test_fixture');
});
