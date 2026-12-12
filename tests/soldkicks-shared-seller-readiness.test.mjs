import test from 'node:test';
import assert from 'node:assert/strict';
import {readSharedSellerReadiness as project} from './fixtures/soldkicks-shared-seller-readiness.mjs';
const id='00000000-0000-4000-8000-000000000001';
const mode='live',platform='acct_1UhWcfL3kS8Xmdg8',deploymentSha='a'.repeat(40);
const now=Date.parse('2026-12-12T12:10:00Z'),checkedAt='2026-12-12T12:05:00Z',accountId='acct_FixtureSeller';
const scope={mode,platform,deploymentSha,databaseRef:'aloahvgxogdhyflipppr'};
const actor={id,emailVerified:true,anonymous:false,tradeRestricted:false,officialOrLegacyOrPilot:false};
const ordinary={mode,platform,sellerId:id,accountId,ownershipVerified:true,profileVerified:true,checkedAt};
const provider={mode,platform,accountId,profileId:id,country:'US',dashboard:'full',feesPayer:'account',
 lossesPayer:'stripe',requirementCollection:'stripe',chargesEnabled:true,payoutsEnabled:true,
 cardPaymentsActive:true,requirementsReady:true,checkedAt};
const auction={mode,platform,sellerId:id,accountId,optInVerified:true,commissionBps:700,checkedAt};
const release={mode,accountId,deploymentSha,enabled:true,checkedAt};
const fixedRelease={...release,directCharges:true,commissionBps:700,verifiedCarrierPayoutControl:true};
const auctionRelease={...release,signedSettlement:true,scheduler:true,browser:true};
const eligible={scope,actor,ordinary,provider,auction,fixedRelease,auctionRelease,now};

test('listing, fixed-price and auction are independent on one exact merchant connection',()=>{
 assert.deepEqual(project({...eligible,auction:null,fixedRelease:null,auctionRelease:null}),
  {listing:'verified',connection:'connection_evidence_matches',fixedPrice:'blocked',auction:'not_enrolled'});
 assert.deepEqual(project({...eligible,fixedRelease:null}),
  {listing:'verified',connection:'connection_evidence_matches',fixedPrice:'blocked',auction:'evidence_verified'});
 assert.deepEqual(project({...eligible,auctionRelease:null}),
  {listing:'verified',connection:'connection_evidence_matches',fixedPrice:'evidence_verified',auction:'blocked'});
});
test('stale provider, wrong seller and mismatch of two connected accounts never imply shared readiness',()=>{
 for(const patch of [{provider:{...provider,profileId:'00000000-0000-4000-8000-000000000002'}},
   {provider:{...provider,checkedAt:'2026-12-12T10:00:00Z'}},{provider:{...provider,lossesPayer:'application'}},
   {auction:{...auction,accountId:'acct_DifferentMerchant'}}]){
  const v=project({...eligible,...patch});assert.equal(v.connection,'review_required');
  assert.equal(v.fixedPrice,'blocked');assert.notEqual(v.auction,'evidence_verified');
 }
});
test('true live settings alone do not prove serving build, protected payouts, or seller auction opt-in',()=>{
 const v=project({...eligible,auctionRelease:{...auctionRelease,deploymentSha:'b'.repeat(40)},
   fixedRelease:{...fixedRelease,verifiedCarrierPayoutControl:false}});
 assert.equal(v.auction,'blocked');assert.equal(v.fixedPrice,'blocked');
 assert.equal(project({...eligible,auction:{...auction,optInVerified:false}}).auction,'review_required');
});
test('sandbox data, Official and pilot identities cannot bleed into ordinary seller capability labels',()=>{
 for(const patch of [{scope:{...scope,databaseRef:'uorfkmptxsgwdkezacyc'}},
   {actor:{...actor,officialOrLegacyOrPilot:true}},{actor:{...actor,emailVerified:false}}]){
  assert.deepEqual(project({...eligible,...patch}),
   {listing:'unavailable',connection:'unavailable',fixedPrice:'unavailable',auction:'unavailable'});
 }
 assert.equal(project({...eligible,provider:{...provider,mode:'test'}}).connection,'review_required');
});
test('readback returns no account IDs, actor IDs, credential/subject details, or action controls',()=>{
 const v=project(eligible);assert.equal(v.fixedPrice,'evidence_verified');assert.equal(v.auction,'evidence_verified');
 assert.equal(Object.isFrozen(v),true);
 assert.deepEqual(Object.keys(v).sort(),['auction','connection','fixedPrice','listing']);
 assert.doesNotMatch(JSON.stringify(v),/acct_|[a-f0-9]{40}|secret|[a-f0-9-]{36}|url|token/);
});
