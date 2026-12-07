import assert from 'node:assert/strict';
import test from 'node:test';
import {inspectLiveSellerPilot,livePilotCreationRetryAllowed,liveSellerPilotStripeContext,planLiveSellerPilotCreate} from '../src/lib/soldkicks-live-seller-onboarding-pilot.mjs';
const id='69b9ba14-2977-436c-ac6c-e4fefe2f50fb';
const acct='acct_FIXTUREPILOT';
const ctx={env:{VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  NEXT_PUBLIC_APP_URL:'https://soldkicks.com',STRIPE_MODE:'test',SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT:'enabled',
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY:'rk_live_FIXTUREONLYNOTAKEY001',SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE:id},
  viewer:{id,email_confirmed_at:'2026-12-06T00:00:00Z'},profile:{id},
  platform:{id:'acct_1UhWcfL3kS8Xmdg8',charges_enabled:true,payouts_enabled:true},
  enrollment:{profileId:id,country:'US',sellerInitiated:true,ownerApproved:true}};
const plan=planLiveSellerPilotCreate(ctx);
const connected={id:acct,...plan.params,charges_enabled:true,payouts_enabled:true,details_submitted:true,
  capabilities:{card_payments:'active',transfers:'active'},requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}};
const read={...ctx,enrollment:{...ctx.enrollment,connectedAccountId:acct},connected};
test('exact dedicated Stripe config, not Express, and stable idempotency',()=>{
  assert.deepEqual(liveSellerPilotStripeContext(ctx.env),{platformAccountId:ctx.platform.id,keyEnvName:'SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY'});
  assert.deepEqual(plan.params.controller,{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}});
  assert.deepEqual(plan.params.capabilities,{card_payments:{requested:true},transfers:{requested:true}});
  assert.equal(plan.params.type,undefined);assert.deepEqual(planLiveSellerPilotCreate(ctx),plan);
});
for(const [key,value] of Object.entries({VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:'https://example.supabase.co',
  NEXT_PUBLIC_APP_URL:'https://another.example',STRIPE_MODE:'live',SOLDKICKS_LIVE_DIRECT_ONBOARDING_PILOT:undefined,
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY:'sk_live_FIXTUREONLYNOTAKEY001',SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE:''})){
  test('fails closed for '+key,()=>assert.equal(planLiveSellerPilotCreate({...ctx,env:{...ctx.env,[key]:value}}),null));
}
test('blocks legacy key reuse, wrong viewer/profile/platform, and missing consent',()=>{
  for(const patch of [{env:{...ctx.env,STRIPE_LIVE_SECRET_KEY:ctx.env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY}},
    {viewer:{...ctx.viewer,id:'wrong'}},{viewer:{...ctx.viewer,email_confirmed_at:null}},
    {profile:{id:'wrong'}},{profile:{id,stripe_account_id:'acct_LEGACY'}},{platform:{...ctx.platform,id:'acct_OTHER'}},
    {enrollment:{...ctx.enrollment,sellerInitiated:false}},{enrollment:{...ctx.enrollment,ownerApproved:false}}]){
    assert.equal(planLiveSellerPilotCreate({...ctx,...patch}),null);
  }
  assert.equal(planLiveSellerPilotCreate(read),null);
});
test('readback fails closed for wrong owner, account, risk, or mode',()=>{
  for(const patch of [{id:'acct_WRONG'},{livemode:false},{country:'CA'},{metadata:{}},
    {controller:{...connected.controller,stripe_dashboard:{type:'express'}}},
    {controller:{...connected.controller,losses:{payments:'application'}}},
    {controller:{...connected.controller,fees:{payer:'application'}}}]){
    assert.equal(inspectLiveSellerPilot({...read,connected:{...connected,...patch}}),null);
  }
  assert.deepEqual(inspectLiveSellerPilot(read),{connectedAccountId:acct,readiness:'verified',onboardingLinkParams:null});
});
test('pending KYC, missing requirements, and inactive capabilities never qualify',()=>{
  for(const patch of [{charges_enabled:false},{payouts_enabled:false},{details_submitted:false},{requirements:undefined},
    {requirements:{...connected.requirements,pending_verification:['verification.document']}},
    {capabilities:{card_payments:'pending',transfers:'active'}},{capabilities:{card_payments:'active',transfers:'pending'}}]){
    const result=inspectLiveSellerPilot({...read,connected:{...connected,...patch}});
    assert.equal(result.readiness,'requirements_pending');
    assert.equal(result.onboardingLinkParams?.account,acct);
  }
});

test('an uncertain live create cannot retry outside the conservative Stripe idempotency window',()=>{
  const reserved='2026-12-06T00:00:00Z';
  assert.equal(livePilotCreationRetryAllowed(reserved,Date.parse('2026-12-06T11:59:59Z')),true);
  assert.equal(livePilotCreationRetryAllowed(reserved,Date.parse('2026-12-06T12:00:00Z')),false);
  assert.equal(livePilotCreationRetryAllowed(reserved,Date.parse('2026-12-05T23:59:59Z')),false);
  assert.equal(livePilotCreationRetryAllowed(undefined),false);
});
