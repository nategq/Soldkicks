import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {sandboxDirectOnboardingConfig,sandboxSellerAccountParams,sandboxSellerMatches,sandboxSellerReady} from '../src/lib/soldkicks-sandbox-seller-onboarding.ts';

const id='69b9ba14-2977-436c-ac6c-e4fefe2f50fb';
const env={SOLDKICKS_DIRECT_SANDBOX_ONBOARDING:'enabled',VERCEL_ENV:'preview',STRIPE_MODE:'test',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',VERCEL_URL:'soldkicks-test.vercel.app',
  SOLDKICKS_DIRECT_SANDBOX_ONBOARDING_PROFILE:id,SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_test_NOTREALTESTKEY'};
const params=sandboxSellerAccountParams(id);
const seller={...params,id:'acct_TESTSELLER',charges_enabled:true,payouts_enabled:true,details_submitted:true,
  capabilities:{card_payments:'active',transfers:'active'},requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}};
test('allows only one authenticated seller on the isolated project and keys',()=>{
  assert.equal(sandboxDirectOnboardingConfig(env,id)?.platform,'acct_1UhOA1LgC2aFSiLC');
  assert.equal(sandboxDirectOnboardingConfig(env,'wrong'),null);
  for(const patch of [{SOLDKICKS_DIRECT_SANDBOX_ONBOARDING:undefined},{VERCEL_ENV:'production'},
    {STRIPE_MODE:'live'},{SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_live_NOTREALKEY'},{VERCEL_URL:'soldkicks.com'},
    {NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}]){
    assert.equal(sandboxDirectOnboardingConfig({...env,...patch},id),null);
  }
});
test('creates only US seller-paid, Stripe liable/full Dashboard configuration',()=>{
  assert.deepEqual(params.controller,{fees:{payer:'account'},losses:{payments:'stripe'},
    requirement_collection:'stripe',stripe_dashboard:{type:'full'}});
  assert.deepEqual(params.capabilities,{card_payments:{requested:true},transfers:{requested:true}});
  assert.equal(params.type,undefined);
});
test('validates owned account settings and Stripe capabilities before readiness',()=>{
  assert.equal(sandboxSellerReady(seller,id),true);
  for(const patch of [{country:'CA'},{metadata:{}},{controller:{...seller.controller,fees:{payer:'application'}}},
    {controller:{...seller.controller,losses:{payments:'application'}}},
    {controller:{...seller.controller,stripe_dashboard:{type:'express'}}}]){
    assert.equal(sandboxSellerMatches({...seller,...patch},id),false);
  }
  for(const patch of [{charges_enabled:false},{payouts_enabled:false},{details_submitted:false},{requirements:undefined},
    {requirements:{...seller.requirements,pending_verification:['card']}},{capabilities:{card_payments:'pending',transfers:'active'}},{capabilities:{card_payments:'active',transfers:'pending'}}]){
    assert.equal(sandboxSellerReady({...seller,...patch},id),false);
  }
});
test('the route keeps the public gate first and avoids Express login for the pilot',()=>{
  const route=readFileSync(new URL('../src/app/api/stripe/onboard/route.ts',import.meta.url),'utf8');
  assert.ok(route.indexOf('!independentSellerOnboardingEnabled(process.env)')<route.indexOf('return sandboxDirectOnboarding(parsed.action'));
  const direct=route.slice(route.indexOf('async function sandboxDirectOnboarding'),route.indexOf('export const POST'));
  assert.match(direct,/billing\.accounts\.retrieve\(null\)\)\.id!==config\.platform/);
  assert.match(direct,/\.is\('stripe_account_id',null\)/);
  assert.doesNotMatch(direct,/createLoginLink/);
});
