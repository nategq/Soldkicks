import test from 'node:test';
import assert from 'node:assert/strict';
import {OFFICIAL_CAPTURE_BUFFER_MS,OFFICIAL_TIMED_SANDBOX_LIMIT_MS,sandboxOfficialRoundEligible,sandboxOfficialBidEligible,
  sandboxOfficialHoldMatches,sandboxOfficialClosePlan} from '../src/lib/official-auction-sandbox-policy.ts';
const start=1_800_000_000_000;
const round={id:'round',sellerId:'own',mode:'timed',startsAt:start,endsAt:start+60_000,openingCents:10000,incrementCents:500,livemode:false};
const stock={isOfficial:true,sellerId:'own',administratorId:'own',reservedUnits:1,checkoutUnavailable:true,fulfillment:'approved-supplier',separateDatabase:true};
const buyer={bidderId:'buyer',cents:10000,authenticated:true,hasUsAddress:true,agreedToWinnerCharge:true};
const hold={intentId:'pi_First',roundId:round.id,bidderId:'buyer',cents:10000,currency:'usd',livemode:false,captureMethod:'manual',state:'requires_capture',captureBefore:round.endsAt+OFFICIAL_CAPTURE_BUFFER_MS};
test('eligibility is isolated to first-party reserved stock no longer purchasable through ordinary checkout',()=>{
  assert.equal(sandboxOfficialRoundEligible(round,stock),true);
  for(const mutation of [{isOfficial:false},{sellerId:'third-party'},{administratorId:'wrong'},{reservedUnits:2},{reservedUnits:0},
    {checkoutUnavailable:false},{fulfillment:'unapproved-supplier'},{separateDatabase:false}]){
    assert.equal(sandboxOfficialRoundEligible(round,{...stock,...mutation}),false);
  }
  assert.equal(sandboxOfficialRoundEligible({...round,endsAt:start+OFFICIAL_TIMED_SANDBOX_LIMIT_MS+1},stock),false);
  assert.equal(sandboxOfficialRoundEligible({...round,mode:'live'},stock),false);
  assert.equal(sandboxOfficialRoundEligible({...round,mode:'live',roomId:'room'},stock),true);
  assert.equal(sandboxOfficialRoundEligible({...round,livemode:true},stock),false);
});
test('bids need authenticated consent and shipping, exact current price, and no existing hold',()=>{
  const ok=(b=buyer,now=start,winner=null,holds=[])=>sandboxOfficialBidEligible(round,b,now,winner,holds);
  assert.equal(ok(),true);
  for(const mutation of [{authenticated:false},{hasUsAddress:false},{agreedToWinnerCharge:false},{bidderId:'own'},{cents:9999},{roomId:'elsewhere'}]){
    assert.equal(ok({...buyer,...mutation}),false);
  }
  assert.equal(ok(buyer,round.endsAt),false);
  assert.equal(ok(buyer,start,null,[hold]),false);
  assert.equal(ok({...buyer,cents:10500},start,hold,[]),false);
  assert.equal(ok({...buyer,bidderId:'new',cents:10500},start,hold,[hold]),true);
  assert.equal(ok({...buyer,bidderId:'new'},start,hold,[hold]),false);
});
test('only a matching manual USD authorization that outlives close may win',()=>{
  assert.equal(sandboxOfficialHoldMatches(round,buyer,hold,start),true);
  for(const mutation of [{captureBefore:hold.captureBefore-1},{cents:10100},{currency:'cad'},{livemode:true},{state:'requires_action'},
    {state:'requires_payment_method'},{captureMethod:'automatic'},{roundId:'wrong'},{bidderId:'wrong'}]){
    assert.equal(sandboxOfficialHoldMatches(round,buyer,{...hold,...mutation},start),false);
  }
  assert.equal(sandboxOfficialHoldMatches(round,buyer,hold,round.endsAt),false);
  assert.equal(sandboxOfficialHoldMatches(round,{...buyer,agreedToWinnerCharge:false},hold,start),false);
});
test('settlement plans one capture, release of every other bound hold, and no fallback charge',()=>{
  const loser={...hold,intentId:'pi_Second',bidderId:'older',cents:9500};
  const other={...hold,intentId:'pi_Unrelated',roundId:'other'};
  const live={...hold,intentId:'pi_Live',livemode:true};
  assert.equal(sandboxOfficialClosePlan(round,round.endsAt-1,hold,[hold,loser]),null);
  assert.deepEqual(sandboxOfficialClosePlan(round,round.endsAt,hold,[hold,loser,loser,other,live]),
    {capture:{intentId:hold.intentId,cents:10000},release:['pi_Second']});
  assert.deepEqual(sandboxOfficialClosePlan(round,hold.captureBefore,hold,[hold,loser]),
    {capture:null,release:['pi_First','pi_Second']});
  assert.deepEqual(sandboxOfficialClosePlan(round,round.endsAt,hold,[loser]),
    {capture:null,release:['pi_Second']});
  assert.deepEqual(sandboxOfficialClosePlan(round,round.endsAt,hold,[hold,{...hold,bidderId:'unexpected'}]),
    {capture:null,release:['pi_First']});
});
