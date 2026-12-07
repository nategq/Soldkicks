import {publicSellerPilotTasks} from '../src/lib/soldkicks-live-seller-onboarding-pilot.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {inspectLiveSellerPilot,livePilotCreationRetryAllowed,liveSellerPilotStripeContext,planLiveSellerPilotCreate,liveSellerPilotEntryAllowed,liveSellerPilotEntryPath,safeSellerPilotHostedUrl,sellerPilotOwnsOfficialInventory} from '../src/lib/soldkicks-live-seller-onboarding-pilot.mjs';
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

test('pilot entry is limited to the exact authenticated seller; Stripe callbacks land on that page',()=>{
  assert.equal(liveSellerPilotEntryAllowed(ctx.env,ctx.viewer),true);
  assert.equal(liveSellerPilotEntryAllowed(ctx.env,{...ctx.viewer,id:acct}),false);
  assert.equal(liveSellerPilotEntryAllowed({...ctx.env,VERCEL_ENV:'preview'},ctx.viewer),false);
  assert.equal(liveSellerPilotEntryAllowed(ctx.env,{...ctx.viewer,email_confirmed_at:null}),false);
  const link=inspectLiveSellerPilot({...read,connected:{...connected,details_submitted:false}}).onboardingLinkParams;
  assert.equal(link.return_url,'https://soldkicks.com'+liveSellerPilotEntryPath+'?returned=1');
  assert.equal(link.refresh_url,'https://soldkicks.com'+liveSellerPilotEntryPath);
});
test('only the authenticated pilot can open the private page; status reads and return never auto-enroll',()=>{
  const file=path=>readFileSync(new URL(path,import.meta.url),'utf8');
  const page=file('../src/app/profile/stripe-seller-pilot/page.tsx');
  assert.match(page,/liveSellerPilotEntryAllowed\(process.env,actor\)/);
  assert.match(page,/requireMarketplaceAccess\(actor.id,true\)/);
  assert.match(page,/profile.stripe_account_id\|\|await sellerPilotOwnsOfficialInventory\(client,actor.id\)/);
  assert.match(page,/index:false/);
  assert.doesNotMatch(page,/syncSeller|\.update\(|\.insert\(/);
  const form=file('../src/app/profile/stripe-seller-pilot/seller-pilot-form.tsx');
  assert.match(form,/if\(!consented\|\|submitting.current/);
  assert.match(form,/JSON.stringify\(\{consent:consentVersion,country:'US'\}\)/);
  assert.match(form,/credentials:'same-origin',cache:'no-store'/);
  assert.match(form,/window\.location\.assign\(url\)/);
  const api=file('../src/app/api/stripe/direct-seller-pilot/route.ts');
  assert.doesNotMatch(api.slice(api.indexOf('export async function GET')),/syncSeller|\.update\(|\.insert\(/);
});
test('Stripe link validation fails closed for foreign, lookalike and credentialized URLs',()=>{
  const good='https://connect.stripe.com/setup/test/start';
  assert.equal(safeSellerPilotHostedUrl(good),good);
  for(const bad of ['http://connect.stripe.com/', 'https://stripe.com/', 'https://connect.stripe.com.example.com/',
    'https://connect.stripe.com:123/', 'https://x:y@connect.stripe.com/', '//connect.stripe.com/', null]){
    assert.equal(safeSellerPilotHostedUrl(bad),null);
  }
});

test('the Official owner check is scoped to one actor, includes historical inventory and fails closed on database error',async()=>{
  const touched=[];
  function fake(data,error=null){
    const q={select:(...a)=>{touched.push(a);return q;},eq:(...a)=>{touched.push(a);return q;},
      limit:(...a)=>{touched.push(a);return q;},maybeSingle:async()=>({data,error})};
    return {from:(...a)=>{touched.push(a);return q;}};
  }
  assert.equal(await sellerPilotOwnsOfficialInventory(fake({id:'official'}),id),true);
  assert.deepEqual(touched,[['sneaker_listings'],['id'],['seller_id',id],['is_official',true],[1]]);
  assert.equal(await sellerPilotOwnsOfficialInventory(fake(null),id),false);
  await assert.rejects(sellerPilotOwnsOfficialInventory(fake(null,new Error('unavailable')),id));
});

test('private dashboard shows grouped actions only and never exposes identity fields under review',()=>{
  const account={requirements:{currently_due:['business_profile.support_phone','business_profile.url','external_account','tos_acceptance.date','tos_acceptance.ip','individual.id_number','new_private_field'],past_due:['external_account'],pending_verification:['individual.id_number']}};
  assert.deepEqual(publicSellerPilotTasks(account),{tasks:['website','phone','bank','agreement','other'],reviewing:true});
  assert.deepEqual(publicSellerPilotTasks({requirements:{pending_verification:['individual.id_number'],currently_due:['individual.id_number']}}),{tasks:[],reviewing:true});
  assert.deepEqual(publicSellerPilotTasks({requirements:{currently_due:[]}}),{tasks:[],reviewing:false});
});

const secondId='53489faf-7aa9-4033-bb67-f99965cc85a9';
const ownerId='98e72fe2-2f11-4a7c-8ae4-8a4737701825';
const altKey='SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_PROFILE';
const bothEnv={...ctx.env,[altKey]:secondId,SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:ownerId,
  SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_CREATE_PROFILE:secondId};
const second={...ctx,env:bothEnv,viewer:{...ctx.viewer,id:secondId,email:'alternate@example.invalid'},
  profile:{id:secondId},enrollment:{...ctx.enrollment,profileId:secondId}};

test('alternate private entry is exact, individually verified, and never replaces the original',()=>{
  assert.equal(liveSellerPilotEntryAllowed(bothEnv,ctx.viewer),true);
  assert.equal(liveSellerPilotEntryAllowed(bothEnv,second.viewer),true);
  assert.equal(liveSellerPilotEntryAllowed(ctx.env,second.viewer),false);
  assert.equal(liveSellerPilotEntryAllowed(bothEnv,{...second.viewer,id:ownerId}),false);
  assert.equal(liveSellerPilotEntryAllowed(bothEnv,{...second.viewer,id:'another-user'}),false);
  assert.equal(liveSellerPilotEntryAllowed(bothEnv,{...second.viewer,email_confirmed_at:null}),false);
  assert.equal(liveSellerPilotEntryAllowed({...bothEnv,VERCEL_ENV:'preview'},second.viewer),false);
  assert.equal(liveSellerPilotEntryAllowed({...bothEnv,SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE:''},second.viewer),false);
  for(const bad of [undefined,'profile@example.invalid',ownerId,id,secondId.toUpperCase(),id+','+secondId,` ${secondId}`]){
    const invalid={...bothEnv,[altKey]:bad};
    assert.equal(liveSellerPilotEntryAllowed(invalid,ctx.viewer),true);
    assert.equal(liveSellerPilotEntryAllowed(invalid,second.viewer),false);
    assert.equal(liveSellerPilotEntryAllowed(invalid,{...second.viewer,id:ownerId}),false);
  }
  assert.equal(liveSellerPilotEntryAllowed({...bothEnv,SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID:undefined},second.viewer),false);
});

test('alternate retries retain separate deterministic provider identity without importing another account',()=>{
  const primary=planLiveSellerPilotCreate({...ctx,env:bothEnv});
  const alternate=planLiveSellerPilotCreate(second);
  assert.deepEqual(primary,plan);
  for(const value of [undefined,'true','enabled','owner-approved',id,ownerId]){
    const env={...bothEnv,SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_CREATE_PROFILE:value};
    assert.equal(planLiveSellerPilotCreate({...second,env}),null);
    assert.deepEqual(planLiveSellerPilotCreate({...ctx,env}),plan);
  }
  assert.deepEqual(planLiveSellerPilotCreate(second),alternate);
  assert.notEqual(primary.options.idempotencyKey,alternate.options.idempotencyKey);
  assert.equal(alternate.params.metadata.profile_id,secondId);
  assert.deepEqual(alternate.params.controller,primary.params.controller);
  assert.equal(planLiveSellerPilotCreate({...second,enrollment:ctx.enrollment}),null);
  assert.equal(planLiveSellerPilotCreate({...second,profile:{id:secondId,stripe_account_id:'acct_LEGACY'}}),null);
  assert.equal(planLiveSellerPilotCreate({...second,enrollment:{...second.enrollment,ownerApproved:false}}),null);
});

test('a known Stripe ID cannot cross the two pilots without matching marker and owner',()=>{
  const altAcct='acct_FIXTUREALTERNATE';
  const altConnected={...connected,id:altAcct,metadata:planLiveSellerPilotCreate(second).params.metadata};
  assert.equal(inspectLiveSellerPilot({...second,enrollment:{...second.enrollment,connectedAccountId:altAcct},
    connected:altConnected})?.readiness,'verified');
  assert.equal(inspectLiveSellerPilot({...second,enrollment:{...second.enrollment,connectedAccountId:acct},connected}),null);
  assert.equal(inspectLiveSellerPilot({...read,env:bothEnv,enrollment:{...read.enrollment,connectedAccountId:altAcct},
    connected:altConnected}),null);
  assert.equal(inspectLiveSellerPilot({...second,enrollment:{...second.enrollment,connectedAccountId:altAcct},
    connected:{...altConnected,metadata:{}}}),null);
});
