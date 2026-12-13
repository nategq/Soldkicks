import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
const local=new Set(['./ordinary-beta-shipping','./ordinary-buy-now-payments','./soldkicks-ordinary-live-winner-guard']);
const hooks=registerHooks({resolve(spec,ctx,next){
  return next(ctx.parentURL?.includes('/src/lib/')&&local.has(spec)?spec+'.ts':spec,ctx);
}});
const {buildOrdinaryLiveClosedAwardReadPort:build,ordinaryLiveClosedAwardRead}=await import(
  '../src/lib/soldkicks-ordinary-live-closed-award-port.ts');
hooks.deregister();

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const locator={roomId:id(1),roundId:id(2)};
const shipping={name:'Fixture',address:{line1:'100 Fixture Way',city:'Detroit',state:'MI',country:'US',postal_code:'48201'}};
const scope={...locator,lane:'ordinary-express-beta-v1',mode:'sandbox',sellerId:id(3),sellerAccount:'acct_fixture',
  buyerId:id(4),winningBidId:id(5),shipping,amountCents:9999,feeCents:700};
const winner={...scope,state:'closed'},claim={...scope,state:'claimed',holdReason:null,claimId:id(6),providerIntentId:null};
const proof={source:'ordinary-live-room-closed-award-v1',winner,claim};
test('only locates a closed award from the private database; returns no attempt key or provider object',async()=>{
  const calls=[];
  const read=build({readPrivate:async(name,args)=>{calls.push([name,args]);return proof;}});
  assert.equal(await read({...locator,winningBidId:id(10)}),null);
  assert.deepEqual(calls,[]);
  const candidate=await read(locator);
  assert.deepEqual(calls,[[ordinaryLiveClosedAwardRead,{p_room:id(1),p_round:id(2)}]]);
  assert.equal(candidate?.state,'candidate_only');
  assert.equal(candidate?.winner.winningBidId,id(5));
  assert.equal(candidate?.requestKey,undefined);
  assert.equal(candidate?.provider,undefined);
});

test('rejects candidate-only DB source, wrong round, replacement winner, non-Sandbox, taken hold and NY',async()=>{
  const nope=[
    {state:'candidate_only',...claim},
    {...proof,winner:{...winner,roundId:id(9)},claim:{...claim,roundId:id(9)}},
    {...proof,claim:{...claim,winningBidId:id(9)}},
    {...proof,claim:{...claim,holdReason:'disputed'}},
    {...proof,claim:{...claim,providerIntentId:'pi_existing'}},
    {...proof,winner:{...winner,mode:'live'},claim:{...claim,mode:'live'}},
    {...proof,winner:{...winner,shipping:{...shipping,address:{...shipping.address,postal_code:'10001'}}}},
  ];
  for(const reply of nope)assert.equal(await build({readPrivate:async()=>reply})(locator),null);
  assert.equal(await build({readPrivate:async()=>{throw Error('RPC unavailable');}})(locator),null);
});
