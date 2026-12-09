import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {liveRoomQueueWrite,projectLiveRoomMerch} from '../src/lib/live-room-buy-now-policy.mjs';
import {
  carrierSignature,eligibleCarrierRelease,hasVerifiedManualPayoutSchedule,parseCarrierAttestation,
  previewCarrierConfig,verifiedCarrierSignature,
} from '../src/lib/marketplace-preview-carrier.ts';

const extension=registerHooks({
  resolve(specifier,context,next){
    if(specifier==='./seller-fees'&&context.parentURL?.endsWith('/marketplace-preview-allocation.ts'))return next(specifier+'.ts',context);
    if(specifier==='./marketplace-preview-allocation'&&context.parentURL?.endsWith('/marketplace-preview-transfer-protocol.ts'))return next(specifier+'.ts',context);
    return next(specifier,context);
  },
});
const {previewTransferGroup,quotePreviewAllocation}=await import('../src/lib/marketplace-preview-allocation.ts');
const {assertPreviewDestinations,assertPreviewPayment,executePreviewTransferLegs,previewAllocationDigest,previewStripeConfig}=
  await import('../src/lib/marketplace-preview-transfer-protocol.ts');
extension.deregister();

test('Up Next strips fixed-price and checkout data, and only accepts a queue write',()=>{
  const roomId='10000000-0000-4000-8000-000000000001';
  const card={id:roomId,brand:'Fixture',model:'Queue pair',size:10,sizeSystem:'US',sizing:null,
    condition:'New',retailCents:7500,photo:'https://example.test/shoe.jpg'};
  const stale={queue:[{...card,priceCents:1000,checkoutUrl:'/checkout'}],queueOptions:[card],
    buyNow:card,buyNowOptions:[card],checkoutEnabled:true,checkoutStatus:'enabled'};
  assert.deepEqual(projectLiveRoomMerch(stale),{queue:[card],queueOptions:null});
  assert.deepEqual(projectLiveRoomMerch(stale,true),{queue:[card],queueOptions:[card]});
  assert.equal(liveRoomQueueWrite.safeParse({roomId,action:'buy_now',ids:[roomId]}).success,false);
  assert.equal(liveRoomQueueWrite.safeParse({roomId,action:'queue',ids:[roomId],checkoutEnabled:true}).success,false);
  assert.equal(liveRoomQueueWrite.safeParse({roomId,action:'queue',ids:[roomId]}).success,true);
});

test('offline fixed-price rehearsal: signed matching carrier acceptance is necessary before one source-bound seller transfer',async()=>{
  const now=Date.parse('2026-12-09T20:00:00Z');
  const orderId='10000000-0000-4000-8000-000000000001';
  const group=previewTransferGroup(orderId);
  const platform='acct_FixtureBuyNowPlatform',seller='acct_FixtureBuyNowSeller',chargeId='ch_FixtureBuyNowCharge',intentId='pi_FixtureBuyNowIntent';
  const env={VERCEL_ENV:'preview',STRIPE_MODE:'test',MARKETPLACE_PREVIEW_TRANSFERS:'enabled',MARKETPLACE_PREVIEW_CARRIER_RELEASE:'enabled',
    MARKETPLACE_PREVIEW_CARRIER_PROVIDER:'local-fixture',MARKETPLACE_PREVIEW_CARRIER_SECRET:'a'.repeat(40),
    MARKETPLACE_PREVIEW_RELEASE_WORKER_SECRET:'b'.repeat(40),
    MARKETPLACE_PREVIEW_RELEASE_POLICY:'accepted-scan',MARKETPLACE_PREVIEW_STRIPE_PLATFORM:platform,
    MARKETPLACE_PREVIEW_STRIPE_DESTINATIONS:seller,MARKETPLACE_PREVIEW_STRIPE_KEY:['rk','test','fixtureOnly'].join('_')};
  const carrier=previewCarrierConfig(env);
  const stripeScope=previewStripeConfig(env);
  assert.equal(previewCarrierConfig({...env,VERCEL_ENV:'production'}),null);
  assert.throws(()=>previewStripeConfig({...env,VERCEL_ENV:'production'}),/disabled/);
  const allocation=quotePreviewAllocation({kind:'regular',grossCents:10000,sellerDestination:seller});
  assert.equal(allocation.feeCents,700);
  assert.equal(allocation.estimatedProcessingCents,320);
  assert.deepEqual(allocation.transfers,[{role:'seller',destination:seller,amountCents:8980}]);

  const charge={id:chargeId,payment_intent:intentId,livemode:false,status:'succeeded',captured:true,paid:true,refunded:false,
    disputed:false,amount_refunded:0,currency:'usd',amount:10000,amount_captured:10000,transfer_group:group};
  const intent={id:intentId,livemode:false,status:'succeeded',latest_charge:chargeId,currency:'usd',amount:10000,
    amount_received:10000,transfer_group:group,metadata:{marketplace_preview_order_id:orderId,
      marketplace_preview_split:'v1',marketplace_preview_allocation:previewAllocationDigest(allocation)}};
  const calls=[],issued=new Map();
  let destinationMode=false,receipt=null,loseWrite=false,scannedAt=null,carrierException=false,autoPayout=false;
  const stripe={
    accounts:{retrieve:async()=>({id:platform})},
    v2:{core:{accounts:{retrieve:async id=>({id,livemode:destinationMode,
      configuration:{recipient:{capabilities:{stripe_balance:{stripe_transfers:{status:'active'}}}}}})}}},
    balanceSettings:{retrieve:async()=>({payments:{payouts:{schedule:{interval:autoPayout?'daily':'manual'}}}})},
    charges:{retrieve:async()=>charge},paymentIntents:{retrieve:async()=>intent},
    transfers:{async create(params,{idempotencyKey}){
      calls.push({params,idempotencyKey});
      if(!issued.has(idempotencyKey))issued.set(idempotencyKey,'tr_FixtureBuyNowOne');
      return {...params,id:issued.get(idempotencyKey),livemode:false};
    }},
  };
  const store={async getReceipt(){return receipt;},async registerAttempt(){return new Date(now).toISOString();},
    async recordReceipt(_role,id){if(loseWrite){loseWrite=false;throw Error('receipt storage unavailable');}receipt=id;}};
  const signTime=String(Math.floor(now/1000));
  const trackingNumber='1Z1234567890123456';
  const event={provider:carrier.provider,eventId:'acceptance_1',orderId,carrier:'UPS',trackingNumber,
    occurredAt:new Date(now-2000).toISOString(),status:'accepted'};
  const encode=body=>Buffer.from(JSON.stringify(body));
  const signature=body=>'v1='+carrierSignature(carrier.secret,signTime,encode(body));
  // In-memory stand-in for the service-only DB RPC, which independently binds
  // the parsed event to the exact paid order, carrier, and tracking number.
  const receive=(body,signed)=>{
    const bytes=encode(body);
    if(!verifiedCarrierSignature(carrier.secret,signTime,signed,bytes,now/1000))return false;
    const parsed=parseCarrierAttestation(JSON.parse(bytes.toString()),carrier.provider,now);
    if(!parsed||parsed.orderId!==orderId||parsed.trackingNumber!==trackingNumber||parsed.carrier!==event.carrier)return false;
    if(['accepted','in_transit'].includes(parsed.status))scannedAt=parsed.occurredAt;
    if(['exception','returned','canceled'].includes(parsed.status))carrierException=true;
    return true;
  };
  const args={stripe,store,orderId,chargeId,allocation,now:()=>now,assertReady:async()=>{
    if(!eligibleCarrierRelease({paymentLivemode:false,shipmentStatus:'shipped',hasRefundOrDispute:charge.disputed,
      hasCarrierException:carrierException,acceptedAt:scannedAt,deliveredAt:null},carrier.mode,carrier.graceMilliseconds,now))
      throw Error('Carrier release is on hold');
    if(!hasVerifiedManualPayoutSchedule(await stripe.balanceSettings.retrieve()))throw Error('Sandbox schedule not manual');
    await assertPreviewPayment(stripe,stripeScope.platformAccount,orderId,chargeId,allocation);
    await assertPreviewDestinations(stripe,stripeScope.platformAccount,stripeScope.destinations,allocation);
  }};
  const run=()=>executePreviewTransferLegs(args);

  const label={...event,eventId:'label_1',status:'label_created'};
  assert.equal(receive(label,signature(label)),true);
  assert.equal(receive(event,signature(label)),false);
  const wrongTracking={...event,trackingNumber:'1Z0000000000000000'};
  assert.equal(receive(wrongTracking,signature(wrongTracking)),false);
  const delivery={...event,eventId:'delivery_1',status:'delivered'};
  assert.equal(receive(delivery,signature(delivery)),true);
  await assert.rejects(run(),/on hold/);
  assert.equal(calls.length,0);

  assert.equal(receive(event,signature(event)),true);
  autoPayout=true;
  await assert.rejects(run(),/schedule not manual/);
  autoPayout=false;destinationMode=true;
  await assert.rejects(run(),/recipient transfers are not active/);
  destinationMode=false;charge.transfer_data={destination:seller};
  await assert.rejects(run(),/eligible sandbox platform payment/);
  delete charge.transfer_data;
  charge.disputed=true;
  await assert.rejects(run(),/on hold/);
  charge.disputed=false;
  assert.equal(calls.length,0);

  loseWrite=true;
  await assert.rejects(run(),/receipt storage unavailable/);
  const accepted=await run();
  assert.deepEqual(accepted,{transfers:[{role:'seller',transferId:'tr_FixtureBuyNowOne'}]});
  assert.deepEqual(await run(),accepted);
  assert.equal(issued.size,1);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0],calls[1]);
  assert.deepEqual(calls[0],{params:{amount:8980,currency:'usd',destination:seller,source_transaction:chargeId,
    transfer_group:group,metadata:{marketplace_preview_order_id:orderId,marketplace_preview_role:'seller'}},
    idempotencyKey:group+'_seller'});
});
