import assert from 'node:assert/strict';
import test from 'node:test';
import {
  carrierSignature,eligibleCarrierRelease,hasVerifiedManualPayoutSchedule,parseCarrierAttestation,previewCarrierConfig,
  readLimitedCarrierBody,validReleaseWorkerAuth,verifiedCarrierSignature,
} from '../src/lib/marketplace-preview-carrier.ts';

const active={
  VERCEL_ENV:'preview',STRIPE_MODE:'test',MARKETPLACE_PREVIEW_TRANSFERS:'enabled',MARKETPLACE_PREVIEW_CARRIER_RELEASE:'enabled',
  MARKETPLACE_PREVIEW_CARRIER_PROVIDER:'fixture-provider',MARKETPLACE_PREVIEW_CARRIER_SECRET:'a'.repeat(40),
  MARKETPLACE_PREVIEW_RELEASE_WORKER_SECRET:'b'.repeat(40),
};
const now=1796420000000;
const orderId='10000000-0000-4000-8000-000000000001';
const signature=Math.floor(now/1000).toString();
const event={provider:'fixture-provider',eventId:'scan_1',orderId,carrier:'UPS',
  trackingNumber:'1Z1234567890123456',status:'in_transit',occurredAt:new Date(now-5000).toISOString()};
const evidence={shipmentStatus:'shipped',paymentLivemode:false,hasRefundOrDispute:false,hasCarrierException:false,
  acceptedAt:new Date(now-5000).toISOString(),deliveredAt:new Date(now-5000).toISOString()};

test('explicit Preview, sandbox, separate provider and worker keys',()=>{
  const ready=previewCarrierConfig(active);
  assert.equal(ready.mode,'delivery-grace');
  assert.equal(ready.graceMilliseconds,48*3600000);
  for(const patch of [{VERCEL_ENV:'production'},{VERCEL_ENV:'development'},{STRIPE_MODE:'live'},{STRIPE_MODE:undefined},
    {MARKETPLACE_PREVIEW_TRANSFERS:undefined},{MARKETPLACE_PREVIEW_CARRIER_RELEASE:undefined},
    {MARKETPLACE_PREVIEW_CARRIER_PROVIDER:undefined},{MARKETPLACE_PREVIEW_CARRIER_SECRET:''},
    {MARKETPLACE_PREVIEW_RELEASE_WORKER_SECRET:active.MARKETPLACE_PREVIEW_CARRIER_SECRET},
    {MARKETPLACE_PREVIEW_DELIVERY_GRACE_HOURS:'0'},{MARKETPLACE_PREVIEW_DELIVERY_GRACE_HOURS:'169'}]){
    assert.equal(previewCarrierConfig({...active,...patch}),null);
  }
  assert.equal(validReleaseWorkerAuth(ready.workerSecret,'Bearer '+ready.workerSecret),true);
  assert.equal(validReleaseWorkerAuth(ready.workerSecret,'Bearer '+ready.secret),false);
});

test('HMAC binds raw body, timestamp and provider credentials; raw tracking is not evidence',()=>{
  const input=Buffer.from(JSON.stringify(event));
  const secret=active.MARKETPLACE_PREVIEW_CARRIER_SECRET;
  const signed='v1='+carrierSignature(secret,signature,input);
  const seconds=now/1000;
  assert.equal(verifiedCarrierSignature(secret,signature,signed,input,seconds),true);
  assert.equal(verifiedCarrierSignature(secret,signature,signed,input,seconds+301),false);
  assert.equal(verifiedCarrierSignature(secret,signature,signed,Buffer.from(JSON.stringify({...event,orderId:'20000000-0000-4000-8000-000000000002'})),seconds),false);
  assert.equal(verifiedCarrierSignature('wrong-provider-key',signature,signed,input,seconds),false);
  assert.deepEqual(parseCarrierAttestation(event,event.provider,now),event);
  for(const invalid of [{trackingNumber:event.trackingNumber},{...event,carrier:'Other'},
    {...event,status:'tracking_entered'},{...event,provider:'unauthenticated'},{...event,livemode:true},
    {...event,occurredAt:new Date(now-15*86400000).toISOString()}]){
    assert.equal(parseCarrierAttestation(invalid,event.provider,now),null);
  }
});

test('only fresh carrier scans or matured delivery qualify, never after a dispute, refund, or exception',()=>{
  assert.equal(eligibleCarrierRelease(evidence,'accepted-scan',0,now),true);
  assert.equal(eligibleCarrierRelease(evidence,'delivery-grace',48*3600000,now),false);
  const deliveredAt=new Date(now-49*3600000).toISOString();
  assert.equal(eligibleCarrierRelease({...evidence,acceptedAt:null,deliveredAt},'delivery-grace',48*3600000,now),false);
  assert.equal(eligibleCarrierRelease({...evidence,deliveredAt},'delivery-grace',48*3600000,now),false);
  const acceptedAt=new Date(now-50*3600000).toISOString();
  assert.equal(eligibleCarrierRelease({...evidence,acceptedAt,deliveredAt},'delivery-grace',48*3600000,now),true);
  assert.equal(eligibleCarrierRelease({...evidence,acceptedAt,deliveredAt},'delivery-grace',50*3600000,now),false);
  for(const blocked of [{paymentLivemode:null},{paymentLivemode:true},{hasRefundOrDispute:true},{hasCarrierException:true},
    {shipmentStatus:'pending'},{acceptedAt:null},{acceptedAt:new Date(now+1000).toISOString()},
    {acceptedAt:new Date(now-15*86400000).toISOString()}]){
    assert.equal(eligibleCarrierRelease({...evidence,...blocked},'accepted-scan',0,now),false);
  }
});

test('carrier body buffering has a hard limit even without Content-Length',async()=>{
  assert.equal(await readLimitedCarrierBody(new Request('https://example.test',{method:'POST',body:'x'.repeat(25)}),24),null);
  assert.deepEqual(await readLimitedCarrierBody(new Request('https://example.test',{method:'POST',body:'ok'}),24),Buffer.from('ok'));
});

test('a read returning a missing or automatic Stripe schedule never clears the release guard',()=>{
  assert.equal(hasVerifiedManualPayoutSchedule({payments:{payouts:{schedule:{interval:'manual'}}}}),true);
  for(const interval of ['daily','weekly','monthly',null,undefined]){
    assert.equal(hasVerifiedManualPayoutSchedule({payments:{payouts:{schedule:{interval}}}}),false);
  }
  assert.equal(hasVerifiedManualPayoutSchedule({}),false);
});

test('the manual schedule provisioning helper only writes for an explicitly approved test recipient',async()=>{
  const {registerHooks}=await import('node:module');
  const loader=registerHooks({
    resolve(specifier,context,next){
      if(specifier==='./marketplace-preview-carrier'&&context.parentURL?.endsWith('/marketplace-preview-payout-schedule.ts')){
        return next(specifier+'.ts',context);
      }
      return next(specifier,context);
    },
  });
  const {ensurePreviewManualPayoutSchedule,confirmSandboxManualSchedule}=await import('../src/lib/marketplace-preview-payout-schedule.ts');
  loader.deregister();
  const platformAccount='acct_fixturePlatform';
  const destination='acct_fixtureSeller';
  let current='weekly', writes=0, livemode=false;
  const stripe={
    accounts:{retrieve:async()=>({id:platformAccount})},
    v2:{core:{accounts:{retrieve:async()=>({id:destination,livemode,configuration:{recipient:{}}})}}},
    balanceSettings:{
      retrieve:async(_params,options)=>{
        assert.equal(options.stripeAccount,destination);
        return {payments:{payouts:{schedule:{interval:current}}}};
      },
      update:async(params,options)=>{
        assert.equal(options.stripeAccount,destination);
        current=params.payments.payouts.schedule.interval;
        writes++;
      },
    },
  };
  const input={env:{...active,MARKETPLACE_PREVIEW_ALLOW_SCHEDULE_CONFIGURATION:'enabled'},stripe,
    platformAccount,approvedDestinations:[destination],destination,confirm:confirmSandboxManualSchedule};
  await assert.rejects(ensurePreviewManualPayoutSchedule({...input,env:{...input.env,VERCEL_ENV:'production'}}));
  await assert.rejects(ensurePreviewManualPayoutSchedule({...input,destination:platformAccount,approvedDestinations:[platformAccount]}));
  await assert.rejects(ensurePreviewManualPayoutSchedule({...input,confirm:'no'}));
  livemode=true;
  await assert.rejects(ensurePreviewManualPayoutSchedule(input));
  livemode=false;
  assert.equal(writes,0);
  assert.deepEqual(await ensurePreviewManualPayoutSchedule(input),{changed:true,interval:'manual'});
  assert.deepEqual(await ensurePreviewManualPayoutSchedule(input),{changed:false,interval:'manual'});
  assert.equal(writes,1);
});
