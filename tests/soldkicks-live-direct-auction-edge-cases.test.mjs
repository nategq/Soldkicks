import assert from 'node:assert/strict';
import test from 'node:test';
import {processDueAuctionRound,reconcileAuctionTerminal} from '../src/lib/soldkicks-live-direct-auction-timer-worker.mjs';

const uid=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
function scenario(afterConfirm){
  const claim={roundId:uid(1),claimKey:uid(2),bidId:uid(3),consentId:uid(4),buyerId:uid(5),sellerId:uid(6),
    state:'charging',intentId:'pi_PreviouslyBound',sellerAccount:'acct_ApprovedSeller',
    customerId:'cus_OnlyWinner',paymentMethodId:'pm_OnlyWinner',amountCents:2200,feeCents:154};
  let status='requires_confirmation',confirms=0,creates=0;
  const actions=[];
  const wrapped=()=>({stripeAccount:claim.sellerAccount,intent:{id:claim.intentId,livemode:true,status,
    amount:2200,amount_received:status==='succeeded'?2200:0,amount_capturable:0,application_fee_amount:154,
    capture_method:'automatic',currency:'usd',customer:claim.customerId,payment_method:claim.paymentMethodId,
    metadata:{soldkicks_auction_round:claim.roundId,soldkicks_auction_claim:claim.claimKey},
    latest_charge:'ch_ForThisIntent'}});
  const store={
    acquireDueRound:async()=>({outcome:'existing_claim',roundId:claim.roundId,claimKey:claim.claimKey}),
    readFrozenClaim:async()=>claim,
    openProviderAttempt:async()=>true,
    commitVerifiedTerminal:async({action})=>{
      assert.equal(action,status==='succeeded'?'paid_order':'zero_capture_relist');
      if(actions.length)return 'duplicate';
      actions.push(action);return 'applied';
    }
  };
  const provider={
    retrieveIntent:async()=>wrapped(),
    createIntent:async()=>{creates++;throw Error('Do not recreate the intent');},
    confirmIntent:async(id,params,options)=>{
      assert.equal(id,claim.intentId);assert.equal(params.off_session,true);
      assert.equal(options.stripeAccount,claim.sellerAccount);
      confirms++;status=afterConfirm;throw Error('Stripe did not return a normal confirmation response');
    }
  };
  return {
    run:()=>processDueAuctionRound(claim.roundId,{store,provider}),
    deliver:(type)=>reconcileAuctionTerminal({},{
      store,verifySignedEvent:async()=>({
        type,eventId:'evt_StripeEvidence',roundId:claim.roundId,claimKey:claim.claimKey,provider:wrapped(),
        charge:{id:'ch_ForThisIntent',payment_intent:claim.intentId,livemode:true,currency:'usd',
          captured:status==='succeeded',paid:status==='succeeded',status:status==='succeeded'?'succeeded':'failed',
          amount_captured:status==='succeeded'?2200:0}
      })
    }),move:next=>{status=next;},calls:()=>({confirms,creates}),actions
  };
}

test('after Stripe requires cardholder authentication, worker retry never creates or confirms again',async()=>{
  const x=scenario('requires_action');
  assert.equal((await x.run()).state,'provider_or_store_pending');
  assert.equal((await x.run()).state,'buyer_authentication_pending');
  assert.equal((await x.deliver('payment_intent.payment_failed')).state,'review');
  assert.deepEqual(x.actions,[]);
  x.move('succeeded'); // simulated completion on the original Stripe intent, not a second charge
  assert.equal((await x.deliver('payment_intent.succeeded')).state,'applied');
  assert.equal((await x.deliver('payment_intent.succeeded')).state,'duplicate');
  assert.deepEqual(x.actions,['paid_order']);
  assert.deepEqual(x.calls(),{confirms:1,creates:0});
});

test('a decline does not relist until authoritative signed cancellation proves zero capture',async()=>{
  const x=scenario('requires_payment_method');
  assert.equal((await x.run()).state,'provider_or_store_pending');
  assert.equal((await x.run()).state,'provider_pending');
  assert.equal((await x.deliver('payment_intent.payment_failed')).state,'review');
  assert.deepEqual(x.actions,[]);
  x.move('canceled');
  assert.equal((await x.deliver('payment_intent.canceled')).state,'applied');
  assert.equal((await x.deliver('payment_intent.canceled')).state,'duplicate');
  assert.deepEqual(x.actions,['zero_capture_relist']);
  assert.deepEqual(x.calls(),{confirms:1,creates:0});
});
