import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const hooks=registerHooks({resolve(spec,ctx,next){
  return next(ctx.parentURL?.endsWith('/soldkicks-ordinary-live-winner-guard.ts')&&
    ['./ordinary-beta-shipping','./ordinary-buy-now-payments'].includes(spec)?spec+'.ts':spec,ctx);
}});
const {planOrdinaryLiveWinnerAttempt:plan}=await import('../src/lib/soldkicks-ordinary-live-winner-guard.ts');
hooks.deregister();
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const shipping={name:'QA winner',address:{line1:'100 Fixture Way',city:'Detroit',state:'MI',country:'US',postal_code:'48201'}};
const scope={lane:'ordinary-express-beta-v1',mode:'sandbox',roomId:id(1),roundId:id(2),
  sellerId:id(3),sellerAccount:'acct_fixture',buyerId:id(4),amountCents:9999,feeCents:700};
const winner={...scope,state:'closed',winningBidId:id(5),shipping};
const claim={...scope,state:'claimed',holdReason:null,claimId:id(6),winningBidId:id(5),shipping,providerIntentId:null};
const request={stage:'prepare',subjectId:scope.buyerId,mode:scope.mode,sellerAccount:scope.sellerAccount,
  amountCents:scope.amountCents,feeCents:scope.feeCents,shipping};

test('only a closed winner can use the exact acquired claim, never other bidders or mismatched terms',()=>{
  assert.equal(plan(winner,claim,request).feeCents,700);
  assert.equal(plan({...winner,state:'open'},claim,request),null);
  assert.equal(plan(winner,null,request),null);
  for(const patch of [{winningBidId:id(9)},{sellerAccount:'acct_forgery'},{buyerId:id(9)},{roundId:id(9)},
    {feeCents:699},{amountCents:10_001},{holdReason:'refund-review'},{mode:'live'},{lane:'existing'}])
    assert.equal(plan(winner,{...claim,...patch},request),null);
  for(const patch of [{subjectId:id(9)},{subjectId:scope.sellerId},{sellerAccount:'acct_forgery'},{mode:'live'},{feeCents:0}])
    assert.equal(plan(winner,claim,{...request,...patch}),null);
});

test('both the reserved claim and requested attempt must use the exact eligible shipping address',()=>{
  for(const address of [{...shipping.address,state:'NY'},{...shipping.address,postal_code:'06390'},
    {...shipping.address,postal_code:'48202'},{...shipping.address,line2:'Apt 2'}]){
    assert.equal(plan(winner,{...claim,shipping:{...shipping,address}},request),null);
    assert.equal(plan(winner,claim,{...request,shipping:{...shipping,address}}),null);
  }
});

test('retries use stable stage-specific keys and confirmation requires the exact bound attempt',()=>{
  const first=plan(winner,claim,request);
  assert.equal(first.requestKey,plan(winner,claim,request).requestKey);
  assert.equal(first.requestKey,plan(winner,{...claim,claimId:id(7)},request).requestKey);
  assert.equal(plan({...winner,mode:'live'},{...claim,mode:'live'},{...request,mode:'live'}),null);
  const intentId='pi_fixture';
  const bound={...claim,providerIntentId:intentId};
  const confirm={...request,stage:'confirm',intentId};
  assert.equal(plan(winner,bound,request),null);
  assert.equal(plan(winner,claim,confirm),null);
  assert.equal(plan(winner,bound,{...confirm,intentId:'pi_other'}),null);
  const second=plan(winner,bound,confirm);
  assert.notEqual(first.requestKey,second.requestKey);
  assert.equal(second.requestKey,plan(winner,bound,confirm).requestKey);
});
