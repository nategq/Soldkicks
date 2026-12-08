import test from 'node:test';
import assert from 'node:assert/strict';
import {readAuctionPreviewScope} from '../src/lib/soldkicks-direct-auction-preview-scope.mjs';
import {buildHostedAuctionPreviewBuyerAdapters} from '../src/lib/soldkicks-direct-auction-preview-buyer.mjs';

const scope=readAuctionPreviewScope({VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-dormant-auction-timer-settlement',
  VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),VERCEL_URL:'soldkicks-preview12-extra-a4a9.vercel.app',
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',STRIPE_MODE:'test',
  SOLDKICKS_DIRECT_AUCTION_HOSTED_QA:'enabled',SOLDKICKS_DIRECT_AUCTION_HOSTED_QA_STRIPE_KEY:'rk_test_'+'A'.repeat(20)});
const u=i=>'97000000-0000-4000-8000-00000000000'+i;
const [room,round,consent,bid,attempt]=[1,2,3,4,5].map(u);
const actor=scope.buyerIds[0], seller=scope.sellerAccountId;
const input={actorId:actor,hostId:scope.hostId,sellerAccountId:seller,roomId:room,roundId:round};
const ack='soldkicks-direct-auction-card-v1';
const customer='cus_OnlyBuyer',method='pm_OnlyBuyer';
const s='cs_test_buyer';
function fixture(){
  const log=[],now=Date.now(),snap={roomId:room,roundId:round,buyerId:actor,accountId:seller,consentId:consent,
    customerId:customer,sessionId:null,paymentMethodId:null,state:'reserved',mayReplay:true};
  let record=null,checked=false,storedBid=null,metadata=null,wrongMode=false,foreignView=false;
  const base='soldkicks_auction_preview_';
  const rpc=async(name,p)=>{
    assert.ok(name.startsWith(base));
    log.push([name,p]);
    if(name===base+'get_buyer_setup')return record;
    if(name===base+'read_actor_view')return {roomId:room,roundId:foreignView?u(9):round,state:'preparing',canBid:true};
    if(name===base+'reserve_buyer_setup'){assert.equal(p.p_customer,customer);assert.equal(p.p_buyer,actor);record={...snap};return record;}
    if(name===base+'bind_buyer_setup'){record={...record,sessionId:p.p_session,state:'session_bound'};return true;}
    if(name===base+'mark_buyer_setup_ready'){record={...record,paymentMethodId:p.p_method,state:'ready'};return true;}
    if(name===base+'read_bid_retry')return storedBid?.bidId===p.p_bid?storedBid:null;
    if(name===base+'read_exact_room_round')return {roomId:room,roundId:round,sellerId:scope.hostId,sellerAccount:seller,
      state:'open',serverNow:new Date(now).toISOString(),openedAt:new Date(now-1000).toISOString(),
      closesAt:new Date(now+30000).toISOString(),nextCents:1000};
    if(name===base+'reserve_entry')return checked?{outcome:'released'}:
      {outcome:'reserved',attemptKey:attempt,replayUntil:new Date(now+10000).toISOString()};
    if(name===base+'record_released_entry'){assert.equal(p.p_live,false);checked=true;return {outcome:'released'};}
    if(name===base+'write_verified_bid'){storedBid={bidId:p.p_bid,amountCents:p.p_amount};return {...storedBid,outcome:'accepted'};}
    throw Error('Unexpected RPC');
  };
  const provider={
    reserveCustomer:async p=>{log.push(['customer',p]);assert.deepEqual(p,{buyerId:actor,sellerAccount:seller,customerId:null});return customer;},
    createSetupSession:async p=>{
      log.push(['checkout',p]);metadata=p.metadata;
      return {stripeAccount:seller,session:{id:s,livemode:false,mode:'setup',status:'open',url:'https://checkout.stripe.com/c/pay',
        customer,metadata}};
    },
    readSession:async()=>({stripeAccount:seller,session:{id:s,livemode:false,mode:'setup',status:'complete',customer,metadata,
      setup_intent:{id:'seti_Proof',livemode:false,usage:'off_session',status:'succeeded',customer,metadata,
        payment_method:{id:method,livemode:false,type:'card',customer}}}}),
    authorizeAndRelease:async p=>{
      log.push(['hold',p]);
      return {authenticatedProvider:true,customerId:customer,paymentMethodId:method,sellerAccount:seller,
        idempotencyKey:p.idempotencyKey,intentId:'pi_Canceled',liveMode:wrongMode,captureMethod:'manual',status:'canceled',
        currency:'usd',authorizedCents:1000,releasedCents:1000,capturedCents:0,capturableCents:0,checkedAt:new Date(now).toISOString()};
    },
  };
  return {browser:buildHostedAuctionPreviewBuyerAdapters({scope,provider,rpc}),log,
    switchMode:()=>{wrongMode=true;},switchView:()=>{foreignView=true;}};
}

test('signed buyer setup, seller-scoped card proof, one canceled hold and exact bid retry share Preview store',async()=>{
  const t=fixture();
  assert.deepEqual(await t.browser.setup({...input,consentVersion:ack}),{state:'setup',url:'https://checkout.stripe.com/c/pay'});
  assert.deepEqual(await t.browser.verify(input),{state:'ready'});
  assert.deepEqual(await t.browser.bid({...input,bidId:bid,amountCents:1000}),{state:'accepted',bidId:bid,amountCents:1000});
  assert.deepEqual(await t.browser.bid({...input,bidId:bid,amountCents:1000}),{state:'accepted',bidId:bid,amountCents:1000});
  const next=u(8);
  assert.deepEqual(await t.browser.bid({...input,bidId:next,amountCents:2000}),{state:'accepted',bidId:next,amountCents:2000});
  assert.equal(t.log.filter(([name])=>name==='hold').length,1);
  assert.equal(t.log.filter(([name])=>name.endsWith('write_verified_bid')).length,2);
});

test('wrong actor, room projection or live verification evidence cannot escape the Sandbox',async()=>{
  const t=fixture();
  assert.deepEqual(await t.browser.setup({...input,actorId:scope.hostId,consentVersion:ack}),{state:'unavailable'});
  assert.deepEqual(t.log,[]);
  t.switchView();
  await t.browser.setup({...input,consentVersion:ack});
  assert.equal(t.log.some(([name])=>name==='customer'),false);
  const x=fixture();
  await x.browser.setup({...input,consentVersion:ack});await x.browser.verify(input);
  x.switchMode();
  assert.deepEqual(await x.browser.bid({...input,bidId:bid,amountCents:1000}),{state:'verification_pending'});
  assert.equal(x.log.some(([name])=>name.endsWith('record_released_entry')),false);
  assert.equal(x.log.some(([name])=>name.endsWith('write_verified_bid')),false);
});
