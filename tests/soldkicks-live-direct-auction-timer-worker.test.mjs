import assert from 'node:assert/strict';
import test from 'node:test';
import {processDueAuctionRound,reconcileAuctionTerminal} from '../src/lib/soldkicks-live-direct-auction-timer-worker.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const unpaid='requires_confirmation';
function fixture(overrides={}){
  const keys={roundId:id(1),claimKey:id(2),bidId:id(3),consentId:id(4),buyerId:id(5),sellerId:id(6)};
  const key={...keys,sellerAccount:'acct_DirectSeller',customerId:'cus_Winner',paymentMethodId:'pm_Winner',
    amountCents:999,feeCents:70,state:'reserved',intentId:null,...overrides};
  let row={...key};
  let stripeState=unpaid;
  let intentOverrides={};
  let chargeId=null;
  let effects=[];
  let issued=false;
  const terminal=[], failures={}, log=[], blocked=new Set();
  function read(){
    return {stripeAccount:key.sellerAccount,intent:{id:'pi_ExactRound',livemode:true,amount:key.amountCents,
      currency:'usd',customer:key.customerId,payment_method:key.paymentMethodId,application_fee_amount:key.feeCents,
      capture_method:'automatic',transfer_data:null,on_behalf_of:null,metadata:{soldkicks_auction_round:key.roundId,soldkicks_auction_claim:key.claimKey},
      status:stripeState,amount_received:stripeState==='succeeded'?key.amountCents:0,amount_capturable:0,latest_charge:chargeId,...intentOverrides}};
  }
  const store={
    async acquireDueRound(){return {outcome:row.intentId?'existing_claim':'claimed',roundId:key.roundId,claimKey:key.claimKey};},
    async readFrozenClaim(){return {...row};},
    async openProviderAttempt(c,lane,k){log.push(['lease',lane,k]);return !blocked.has(lane);},
    async bindIntent(c,value){log.push(['bind',value]);if(row.intentId&&row.intentId!==value)return false;
      row={...row,state:'charging',intentId:value};return true;},
    async commitVerifiedTerminal(x){
      log.push(['commit',x.action,x.eventId]);
      if(terminal.length)return terminal[0].action===x.action?'duplicate':'conflict';
      terminal.push(x);row={...row,state:x.action==='paid_order'?'paid':'relisted'};return 'applied';
    }
  };
  const provider={
    async createIntent(body,options){
      log.push(['create',body,options]);
      if(!issued){issued=true;effects.push('create');}
      if(failures.create){delete failures.create;throw Error('ambiguous create');}
      return read();
    },
    async retrieveIntent(pi,options){log.push(['retrieve',pi,options]);return read();},
    async confirmIntent(pi,body,options){log.push(['confirm',pi,body,options]);effects.push('confirm');
      if(failures.confirm){delete failures.confirm;stripeState='succeeded';chargeId='ch_Bound';throw Error('lost response');}
      if(stripeState===unpaid){stripeState='succeeded';chargeId='ch_Bound';}
      return read();
    }
  };
  const turn=()=>processDueAuctionRound(key.roundId,{store,provider});
  const event=(type,e={})=>({type,eventId:'evt_Terminal',provider:read(),roundId:key.roundId,claimKey:key.claimKey,
    charge:chargeId?{id:chargeId,payment_intent:'pi_ExactRound',livemode:true,currency:'usd',captured:stripeState==='succeeded',
      paid:stripeState==='succeeded',status:stripeState==='succeeded'?'succeeded':'failed',amount_captured:stripeState==='succeeded'?key.amountCents:0}:null,...e});
  const reconcile=e=>reconcileAuctionTerminal(e,{store,verifySignedEvent:async()=>e});
  return {turn,reconcile,event,log,effects:()=>effects,terminal,store,provider,key,failures,blocked,
    status:s=>{stripeState=s;},charge:c=>{chargeId=c;},intent:x=>{intentOverrides=x;}};
}

test('one exact winner direct charge, 7% rounded once, signed success alone writes order',async()=>{
  const t=fixture();
  assert.deepEqual(await t.turn(),{state:'await_signed_terminal'});
  assert.equal(t.terminal.length,0);
  const [,a,opt]=t.log.find(x=>x[0]==='create');
  assert.deepEqual([a.amount,a.application_fee_amount,a.customer,a.payment_method,a.confirm],[999,70,'cus_Winner','pm_Winner',false]);
  assert.equal(opt.stripeAccount,'acct_DirectSeller');assert.equal(a.transfer_data,undefined);
  const confirm=t.log.find(x=>x[0]==='confirm');assert.equal(confirm[2].off_session,true);
  assert.notEqual(confirm[3].idempotencyKey,opt.idempotencyKey);
  assert.deepEqual(await t.turn(),{state:'await_signed_terminal'});
  assert.deepEqual(t.effects(),['create','confirm']);
  const e=t.event('payment_intent.succeeded');
  assert.deepEqual(await t.reconcile(e),{state:'applied'});
  assert.equal(t.terminal[0].action,'paid_order');
  assert.deepEqual(await t.reconcile(e),{state:'duplicate'});
  assert.equal(t.terminal.length,1);
  assert.deepEqual(await t.turn(),{state:'no_work'});
});

test('ambiguous creation must reuse the same idempotency reservation; no duplicate provider effect',async()=>{
  const t=fixture();t.failures.create=true;
  assert.deepEqual(await t.turn(),{state:'provider_or_store_pending'});
  assert.deepEqual(await t.turn(),{state:'await_signed_terminal'});
  const calls=t.log.filter(x=>x[0]==='create');assert.equal(calls.length,2);
  assert.deepEqual(calls[1],calls[0]);
  assert.deepEqual(t.effects(),['create','confirm']);
});

test('an expired or unavailable provider-attempt lease never calls Stripe',async()=>{
  const t=fixture();t.blocked.add('create');
  assert.deepEqual(await t.turn(),{state:'review'});
  assert.equal(t.log.filter(x=>x[0]==='create'||x[0]==='confirm').length,0);
  assert.equal(t.terminal.length,0);
});

test('lost confirmation response never charges a second intent or a runner-up',async()=>{
  const t=fixture();t.failures.confirm=true;
  assert.deepEqual(await t.turn(),{state:'provider_or_store_pending'});
  assert.deepEqual(await t.turn(),{state:'await_signed_terminal'});
  assert.deepEqual(t.effects(),['create','confirm']);assert.equal(t.terminal.length,0);
});

test('SCA and a declined payment method stay pending until signed zero-capture cancellation',async()=>{
  const t=fixture({state:'charging',intentId:'pi_ExactRound'});
  t.status('requires_action');
  assert.deepEqual(await t.turn(),{state:'buyer_authentication_pending'});
  t.status('requires_payment_method');
  assert.deepEqual(await t.turn(),{state:'provider_pending'});
  const failed=t.event('payment_intent.payment_failed');
  assert.deepEqual(await t.reconcile(failed),{state:'review'});
  t.status('canceled');
  assert.deepEqual(await t.turn(),{state:'await_signed_terminal'});
  assert.deepEqual(await t.reconcile(t.event('payment_intent.canceled')),{state:'review'});
  assert.equal(t.terminal.length,0);
  const e=t.event('payment_intent.canceled',{chargeAbsent:true});
  assert.deepEqual(await t.reconcile(e),{state:'applied'});
  assert.deepEqual(await t.reconcile({...e,eventId:'evt_Repeat'}),{state:'duplicate'});
  assert.equal(t.terminal[0].action,'zero_capture_relist');
  assert.deepEqual(t.effects(),[]);
});

test('wrong live mode, provider routing, amount, or account never confirms',async()=>{
  for(const fields of [{livemode:false},{transfer_data:{destination:'acct_Different'}},{amount:1000},{application_fee_amount:71},{customer:'cus_Loser'}]){
    const t=fixture({intentId:'pi_ExactRound'});t.intent(fields);
    assert.deepEqual(await t.turn(),{state:'review'});
    assert.deepEqual(t.effects(),[]);
  }
  const t=fixture({intentId:'pi_ExactRound'});
  const real=t.provider.retrieveIntent;
  t.provider.retrieveIntent=async(...args)=>({...await real(...args),stripeAccount:'acct_Another'});
  assert.deepEqual(await t.turn(),{state:'review'});
});

test('event must be signed/verified and bind the exact latest Charge',async()=>{
  const t=fixture({intentId:'pi_ExactRound',state:'charging'});
  t.status('succeeded');t.charge('ch_Bound');
  const correct=t.event('payment_intent.succeeded');
  for(const e of [null,{...correct,claimKey:id(999)},{...correct,provider:{...correct.provider,stripeAccount:'acct_Other'}},
    {...correct,charge:{...correct.charge,id:'ch_Wrong'}},{...correct,charge:{...correct.charge,payment_intent:'pi_Wrong'}},
    {...correct,charge:{...correct.charge,amount_captured:998}}]){
    assert.deepEqual(await t.reconcile(e),{state:'review'});
  }
  assert.equal(t.terminal.length,0);
  assert.deepEqual(await reconcileAuctionTerminal(correct,{store:t.store,verifySignedEvent:async()=>{throw Error('invalid signature');}}),
    {state:'provider_or_store_pending'});
  assert.deepEqual(await t.reconcile(correct),{state:'applied'});
});

test('captured or unrelated charge blocks relisting even after an Intent is shown canceled',async()=>{
  const t=fixture({intentId:'pi_ExactRound',state:'charging'});
  t.status('canceled');t.charge('ch_Bound');
  const correct=t.event('payment_intent.canceled');
  assert.deepEqual(await t.reconcile({...correct,charge:{...correct.charge,captured:true,amount_captured:999}}),{state:'review'});
  assert.deepEqual(await t.reconcile({...correct,charge:{...correct.charge,id:'ch_Wrong'}}),{state:'review'});
  assert.deepEqual(await t.reconcile({...correct,chargeAbsent:true,charge:null}),{state:'review'});
  assert.deepEqual(await t.reconcile(correct),{state:'applied'});
  assert.equal(t.terminal[0].action,'zero_capture_relist');
});

test('no due winner and inconsistent fee never call provider',async()=>{
  for(const outcome of ['not_due','no_bid','unavailable']){
    const t=fixture();t.store.acquireDueRound=async()=>({outcome});
    assert.deepEqual(await t.turn(),{state:outcome});assert.deepEqual(t.effects(),[]);
  }
  const t=fixture({feeCents:69});
  assert.deepEqual(await t.turn(),{state:'review'});assert.deepEqual(t.effects(),[]);
});


test('Stripe authentication-required exception recovers only from a bound seller-scoped intent read',async()=>{
  const t=fixture({state:'charging',intentId:'pi_ExactRound'});
  let attempted=0;
  t.provider.confirmIntent=async()=>{
    attempted++;
    t.status('requires_payment_method');
    t.intent({payment_method:null,last_payment_error:{code:'authentication_required',payment_method:{id:t.key.paymentMethodId}}});
    throw Object.assign(new Error('Issuer challenge'),{code:'authentication_required',payment_intent:{id:'pi_Untrusted'}});
  };
  assert.deepEqual(await t.turn(),{state:'buyer_authentication_pending'});
  assert.deepEqual(await t.turn(),{state:'buyer_authentication_pending'});
  assert.equal(attempted,1);
  assert.equal(t.terminal.length,0);
  assert.equal(t.log.filter(([call])=>call==='retrieve').length,3);
  t.intent({payment_method:null,last_payment_error:{code:'authentication_required',payment_method:{id:'pm_WrongCard'}}});
  assert.deepEqual(await t.turn(),{state:'review'});
  assert.equal(attempted,1);
  assert.equal(t.terminal.length,0);
});

test('issuer challenge response is not an actionable state after any capture',async()=>{
  const t=fixture({state:'charging',intentId:'pi_ExactRound'});
  t.status('requires_action');
  t.intent({amount_received:100});
  assert.deepEqual(await t.turn(),{state:'review'});
  assert.deepEqual(t.effects(),[]);
});

test('exact definitive issuer decline cancels only the bound intent and awaits signed zero-capture settlement',async()=>{
  const t=fixture({state:'charging',intentId:'pi_ExactRound'});
  let cancel=0;
  t.provider.confirmIntent=async()=>{
    t.status('requires_payment_method');
    t.intent({last_payment_error:{code:'card_declined',decline_code:'insufficient_funds',payment_method:{id:t.key.paymentMethodId}}});
    throw Object.assign(Error('Issuer decline'),{code:'card_declined',payment_intent:{id:'pi_Untrusted'}});
  };
  t.provider.cancelDefinitiveDecline=async(pi,c,options)=>{
    cancel++;
    assert.equal(pi,'pi_ExactRound');assert.equal(c.buyerId,t.key.buyerId);
    assert.equal(options.stripeAccount,t.key.sellerAccount);
    assert.match(options.idempotencyKey,/^soldkicks-auction-v1-decline-cancel-/);
    t.status('canceled');
    return t.provider.retrieveIntent(pi,options);
  };
  assert.deepEqual(await t.turn(),{state:'await_signed_terminal'});
  assert.deepEqual(await t.turn(),{state:'await_signed_terminal'});
  assert.equal(cancel,1);assert.equal(t.terminal.length,0);
  assert.deepEqual(await t.reconcile(t.event('payment_intent.canceled',{chargeAbsent:true})),{state:'applied'});
  assert.equal(t.terminal[0].action,'zero_capture_relist');
});

test('generic declines, uncertain or mismatched failures and authentication never invoke cancel',async()=>{
  for(const [code,decline,paymentMethod] of [['card_declined','generic_decline',null],
    ['card_declined','insufficient_funds','pm_Wrong'],['authentication_required','authentication_required',null]]){
    const t=fixture({state:'charging',intentId:'pi_ExactRound'});
    t.status('requires_payment_method');
    t.intent({last_payment_error:{code,decline_code:decline,
      ...(paymentMethod?{payment_method:{id:paymentMethod}}:{})}});
    let cancellations=0;t.provider.cancelDefinitiveDecline=async()=>{cancellations++;};
    assert.equal((await t.turn()).state,code==='authentication_required'?'buyer_authentication_pending':'provider_pending');
    assert.equal(cancellations,0);assert.deepEqual(t.effects(),[]);
  }
});

test('signed canceled intent with cleared method needs exact fresh uncaptured Charge card binding',async()=>{
 const t=fixture({state:'charging',intentId:'pi_ExactRound'});
 t.status('canceled');t.charge('ch_Bound');t.intent({payment_method:null});
 const event=t.event('payment_intent.canceled');
 assert.deepEqual(await t.reconcile({...event,charge:{...event.charge,payment_method:'pm_Wrong'}}),{state:'review'});
 assert.deepEqual(await t.reconcile({...event,charge:{...event.charge,payment_method:t.key.paymentMethodId}}),{state:'applied'});
 assert.equal(t.terminal[0].action,'zero_capture_relist');
});
