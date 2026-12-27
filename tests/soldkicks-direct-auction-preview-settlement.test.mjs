import assert from 'node:assert/strict';
import test from 'node:test';
import {readAuctionPreviewScope} from '../src/lib/soldkicks-direct-auction-preview-scope.mjs';
import {runDirectAuctionPreviewWorker,receiveDirectAuctionPreviewTerminal} from '../src/lib/soldkicks-direct-auction-preview-settlement.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const roomId=id(1),roundId=id(2),claimKey=id(3);
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
 VERCEL_URL:'soldkicks-123456789-extra-a4a9.vercel.app',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
 STRIPE_MODE:'test',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA:'enabled',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_test_SyntheticExampleOnly',
 SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WORKER_SECRET:'SyntheticExampleOnlyWorkerSecretLONG',
 SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WEBHOOK_SECRET:['whsec','FixtureOnlySyntheticPreviewSettlementSecret'].join('_')};
const scope=readAuctionPreviewScope(env);
const request=(event=false,token=env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WORKER_SECRET)=>new Request(scope.origin+
 (event?'/api/webhooks/stripe-auction-preview-winner':'/api/internal/auction-preview-worker'),{
 method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json','stripe-signature':'fixtureSignature'},
 body:JSON.stringify({roomId,roundId})});

function fixture({attested=true,providerMode=false}={}){
 let frozen={roomId,roundId,claimKey,bidId:id(4),consentId:id(5),buyerId:scope.buyerIds[0],sellerId:scope.hostId,
   sellerAccount:scope.sellerAccountId,customerId:'cus_Test',paymentMethodId:'pm_Test',amountCents:1000,feeCents:70,
   intentId:null,state:'reserved'};
 let pi;
 const stripeCalls=[],dbCalls=[];
 const attach={...frozen,sellerAccount:scope.sellerAccountId,closesAt:'2026-12-07T00:01:00Z',openedAt:'2026-12-07T00:00:00Z',
   serverNow:'2026-12-07T00:01:01Z',state:'open'};
 const deps={env,async rpc(name,args){
  dbCalls.push(name);assert.ok(name.startsWith('soldkicks_auction_preview_'));
  switch(name.replace('soldkicks_auction_preview_','')){
   case 'assert_scope':return attested?{state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'}:null;
   case 'read_exact_room_round':return attach;
   case 'acquire_mapped_round':return {outcome:'claimed',roundId,claimKey};
   case 'read_exact_claim':return frozen;
   case 'reserve_provider_lane':return true;
   case 'bind_provider_intent':frozen={...frozen,intentId:args.p_intent};return true;
   case 'consume_verified_terminal':return 'applied';
   case 'release_paid_room':return 'applied';
   default:throw Error(name);
  }
 },makeStripe(key){assert.equal(key,scope.stripeKey);stripeCalls.push('new');
 return {accounts:{retrieve:async id=>id?{id,type:'standard',charges_enabled:true,payouts_enabled:true,capabilities:{card_payments:'active'}}:{id:scope.platformAccountId}},
   webhooks:{constructEventAsync:async()=>({id:'evt_test',account:scope.sellerAccountId,livemode:false,type:'payment_intent.succeeded',data:{object:pi}})},
   paymentIntents:{async create(p,o){assert.equal(o.stripeAccount,scope.sellerAccountId);stripeCalls.push('create');
      pi={...p,id:'pi_Sandbox',livemode:providerMode,object:'payment_intent',status:'requires_confirmation',amount_received:0,amount_capturable:0};return pi;},
    async confirm(i,p,o){assert.equal(o.stripeAccount,scope.sellerAccountId);assert.equal(i,pi.id);stripeCalls.push('confirm');
      pi={...pi,status:'succeeded',amount_received:1000,latest_charge:{id:'ch_Sandbox',object:'charge',payment_intent:pi.id,
        livemode:false,paid:true,captured:true,status:'succeeded',amount_captured:1000,currency:'usd',disputed:false,
        refunded:false,amount_refunded:0,payment_method_details:{type:'card'}}};return pi;},
    async retrieve(i,p,o){assert.equal(o.stripeAccount,scope.sellerAccountId);assert.equal(i,pi.id);return pi;},
   }
 };
 }};
 return {deps,stripeCalls,dbCalls};
}
test('shared worker and terminal only use attested Sandbox RPCs and connected test Stripe',async()=>{
 const f=fixture();
 assert.equal((await (await runDirectAuctionPreviewWorker(request(),f.deps)).json()).state,'await_signed_terminal');
 assert.equal(f.dbCalls.includes('soldkicks_auction_preview_consume_verified_terminal'),false);
 assert.equal((await (await receiveDirectAuctionPreviewTerminal(request(true),f.deps)).json()).state,'received');
 assert.equal(f.stripeCalls.filter(x=>x==='create').length,1);
 assert.equal(f.stripeCalls.filter(x=>x==='confirm').length,1);
 assert.equal(f.dbCalls.filter(x=>x==='soldkicks_auction_preview_consume_verified_terminal').length,1);
});
test('wrong bearer, wrong DB proof, and live-labeled Stripe results fail closed',async()=>{
 const bad=fixture();
 assert.equal((await runDirectAuctionPreviewWorker(request(false,'wrong'),bad.deps)).status,404);
 assert.deepEqual(bad.dbCalls,[]);
 const unproved=fixture({attested:false});
 assert.equal((await runDirectAuctionPreviewWorker(request(),unproved.deps)).status,404);
 assert.equal((await receiveDirectAuctionPreviewTerminal(request(true),unproved.deps)).status,404);
 assert.deepEqual(unproved.stripeCalls,[]);
 const wrongMode=fixture({providerMode:true});
 assert.equal((await runDirectAuctionPreviewWorker(request(),wrongMode.deps)).status,503);
 assert.equal(wrongMode.stripeCalls.includes('confirm'),false);
 assert.equal(wrongMode.dbCalls.includes('soldkicks_auction_preview_bind_provider_intent'),false);
});

test('documented Vercel transport parameter is accepted only on the Stripe-signed webhook path',async()=>{
 const f=fixture();
 const webhook=scope.origin+'/api/webhooks/stripe-auction-preview-winner';
 const query='?x-vercel-protection-bypass=SyntheticOnly123456';
 const post=(url,headers={})=>new Request(url,{method:'POST',headers,body:'{}'});
 assert.equal((await receiveDirectAuctionPreviewTerminal(post(webhook+query),f.deps)).status,400);
 assert.equal((await receiveDirectAuctionPreviewTerminal(post(webhook+query+'&unexpected=1'),f.deps)).status,404);
 assert.equal((await runDirectAuctionPreviewWorker(post(scope.origin+'/api/internal/auction-preview-worker'+query,{
   authorization:'Bearer '+env.SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_WORKER_SECRET,
 }),f.deps)).status,404);
 await runDirectAuctionPreviewWorker(request(),f.deps);
 assert.equal((await receiveDirectAuctionPreviewTerminal(post(webhook+query,{'stripe-signature':'fixtureSignature'}),f.deps)).status,200);
});
