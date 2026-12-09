import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {inspectMultiSellerHostedQA as check} from '../scripts/soldkicks-multi-seller-hosted-qa-preflight.mjs';
const src=readFileSync(new URL('../scripts/soldkicks-multi-seller-hosted-qa-preflight.mjs',import.meta.url),'utf8');
const names=[...src.match(/const names=\[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map(x=>x[1]);
const sha='d'.repeat(40),branch='soldkicks-open-seller-auctions';
const host='https://soldkicks-fixture123-extra-a4a9.vercel.app';
const platform='acct_1UhOA1LgC2aFSiLC',sandbox='uorfkmptxsgwdkezacyc';
const exact={
  deployment:{sha,branch,generatedOrigin:host,environment:'preview',state:'READY',protected:true,isProductionAlias:false},
  config:{entries:names.map(name=>({name,branch,targets:['preview'],sensitive:true})),
    effectiveProjectRef:sandbox,stripeMode:'test',effectiveAppOrigin:host,sandboxEnabled:true,browserMode:'rehearsal',browserPaymentsMode:'rehearsal',serverOriginSource:'VERCEL_URL',
    liveFlagsOff:true,keyModeVerified:'test',publishableModeVerified:'test',distinctCredentialLanes:true},
  db:{projectRef:sandbox,namespace:'soldkicks_auction_multi_test',scopeOrigin:host,platformId:platform,
    withoutBrowserPrivileges:true,scopeState:'sandbox_verified',
    serviceOnlyOperations:['assert_scope','attest_historical_seller','browser_actor','browser_draft','read_exact_room_round','acquire_mapped_round',
      'read_exact_claim','reserve_provider_lane','bind_provider_intent','read_winner_auth_claim','reserve_winner_auth',
      'consume_verified_terminal','release_paid_room']},
  sandboxStripe:{platformId:platform,livemode:false,sellers:[1,2].map(i=>({
    accountId:'acct_SyntheticSeller'+i,profileId:'00000000-0000-4000-8000-00000000000'+i,
    providerProfileId:'00000000-0000-4000-8000-00000000000'+i,
    providerAttested:true,databaseApproved:true,testMode:true,
  })),endpoint:{origin:host,path:'/api/webhooks/stripe-auction-multi-seller-sandbox',status:'enabled',connect:true,
    livemode:false,events:['payment_intent.succeeded','payment_intent.canceled'],protectionBypassScoped:true}},
  callbacks:{workerPath:'/api/internal/auction-multi-seller-sandbox-worker',winnerAuthPath:'/api/live/direct-auction-sandbox/winner-auth',
    winnerAuthOrigin:host,onlySandboxBrowserBindings:true,signedRouteRejectsUnsigned:true,
    buyerSetupVerifiedSameOrigin:true,buyerSetupReturnVerifiedSameRoom:true},
};
test('exact protected preview can be ready for rehearsal without claiming a transaction or callback was sent',()=>{
 assert.deepEqual(check(exact,sha),{state:'READY_TO_REHEARSE',failures:[],rehearsalExecuted:false,networkActions:0});
});
test('wrong branch, SHA, mode, database, merchant, callback or shared credentials fail closed',()=>{
 for(const [mutate,reason] of [
   [e=>{e.deployment.sha='0'.repeat(40);},'exact_commit_unverified'],
   [e=>{e.deployment.protected=false;},'protected_preview_unverified'],
   [e=>{e.deployment.generatedOrigin='https://soldkicks.com';},'protected_preview_unverified'],
   [e=>{e.config.entries[0].branch='main';},'branch_scope_NEXT_PUBLIC_SUPABASE_URL'],
   [e=>{e.config.stripeMode='live';},'effective_preview_scope_unverified'],
   [e=>{e.config.browserPaymentsMode='off';},'effective_preview_scope_unverified'],
   [e=>{e.config.serverOriginSource='Host';},'effective_preview_scope_unverified'],
   [e=>{e.config.entries=e.config.entries.filter(x=>!x.name.endsWith('BROWSER_PAYMENTS'));},
    'branch_scope_SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS'],
   [e=>{e.config.distinctCredentialLanes=false;},'effective_test_credentials_unverified'],
   [e=>{e.db.projectRef='aloahvgxogdhyflipppr';},'sandbox_database_attestation_unverified'],
   [e=>{e.sandboxStripe.sellers[1].accountId='acct_1Ujk8ALgC2nAxcaz';},'two_sandbox_merchants_unverified'],
   [e=>{e.sandboxStripe.endpoint.livemode=true;},'signed_connect_destination_unverified'],
   [e=>{e.sandboxStripe.endpoint.events=['payment_intent.succeeded'];},'signed_connect_destination_unverified'],
   [e=>{e.callbacks.winnerAuthPath='/api/live/direct-auction/winner-auth';},'sandbox_worker_and_3ds_routes_unverified'],
   [e=>{e.callbacks.buyerSetupReturnVerifiedSameRoom=false;},'sandbox_buyer_setup_or_return_unverified'],
 ]){
  const e=structuredClone(exact);mutate(e);const verdict=check(e,sha);
  assert.equal(verdict.state,'BLOCKED');assert.ok(verdict.failures.includes(reason));assert.equal(verdict.networkActions,0);
 }
});
test('untrusted input and embedded credential values are never echoed',()=>{
 const e=structuredClone(exact);
 e.config.entries.push({name:'private-credential-marker',value:'private-credential-marker'});
 e.db.serviceOnlyOperations={};
 e.sandboxStripe.sellers=[null,null];
 assert.doesNotMatch(JSON.stringify(check(e,sha)),/private-credential-marker/);
 assert.equal(check({},undefined).state,'BLOCKED');
});

test('the historical Sandbox account is accepted for only its exact profile with independent marker and DB proof',()=>{
 const e=structuredClone(exact);
 const historic={accountId:'acct_1Ujk8ALgC2nAxcaz',profileId:'19ea7346-52ca-45c4-a575-f898fd04ed5d',
   providerProfileId:'19ea7346-52ca-45c4-a575-f898fd04ed5d',providerAttested:true,databaseApproved:true,testMode:true,
   historicalAttestation:true,soldkicks_onboarding_scope:'soldkicks_sandbox_direct_onboarding_v1'};
 e.sandboxStripe.sellers[0]=historic;
 assert.equal(check(e,sha).state,'READY_TO_REHEARSE');
 for(const wrong of [
  {historicalAttestation:false}, {soldkicks_onboarding_scope:'wrong_scope'}, {providerAttested:false},
  {providerProfileId:'00000000-0000-4000-8000-000000000001'},
  {profileId:'00000000-0000-4000-8000-000000000001',providerProfileId:'00000000-0000-4000-8000-000000000001'},
  {accountId:'acct_SyntheticOtherMerchant'}, {databaseApproved:false}, {testMode:false},
 ]){
  const bad=structuredClone(e);bad.sandboxStripe.sellers[0]={...historic,...wrong};
  assert.ok(check(bad,sha).failures.includes('two_sandbox_merchants_unverified'));
 }
 e.sandboxStripe.sellers[1]={...e.sandboxStripe.sellers[1],accountId:'acct_1UhZiHLXC9a8QD9m'};
 assert.ok(check(e,sha).failures.includes('two_sandbox_merchants_unverified'));
});
