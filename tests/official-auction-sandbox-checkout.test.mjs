import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const account='acct_1UhOA1LgC2aFSiLC';
const key='rk_test_checkout_fixture';
let fixture;
globalThis[Symbol.for('sk-auction-checkout-fixture')]={
  createStripe:()=>fixture,
  RequestError:class extends Error {constructor(message,status){super(message);this.status=status;}},
};
const stub='data:text/javascript,'+encodeURIComponent(
  "const data=globalThis[Symbol.for('sk-auction-checkout-fixture')]; export const RequestError=data.RequestError; export default class Stripe{constructor(){return data.createStripe();}};",
);
const hooks=registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.endsWith('/official-auction-sandbox-checkout.ts')&&
    ['server-only','stripe','./server'].includes(specifier))return {shortCircuit:true,url:stub};
  return next(specifier,context);
}});
let officialPreviewStripe;
try{({officialPreviewStripe}=await import('../src/lib/official-auction-sandbox-checkout.ts'));}
finally{hooks.deregister();}

test('card setup requires exact account and an explicitly non-live provider balance',async()=>{
  const calls=[];
  let providerAccount=account,mode=false,unavailable=false;
  fixture={
    accounts:{retrieve:async()=>{calls.push('account');return {id:providerAccount};}},
    balance:{retrieve:async()=>{
      calls.push('balance');
      if(unavailable)throw new Error('unmasked provider error');
      return {livemode:mode};
    }},
  };
  const masked={status:409,message:'Wrong Official Auction Sandbox account or mode.'};
  assert.equal(await officialPreviewStripe(key,account),fixture);
  assert.deepEqual(calls.splice(0),['account','balance']);
  for(const invalid of [true,undefined]){
    mode=invalid;
    await assert.rejects(officialPreviewStripe(key,account),masked);
    assert.deepEqual(calls.splice(0),['account','balance']);
  }
  unavailable=true;
  await assert.rejects(officialPreviewStripe(key,account),masked);
  assert.deepEqual(calls.splice(0),['account','balance']);
  providerAccount='acct_Unrelated';
  await assert.rejects(officialPreviewStripe(key,account),masked);
  assert.deepEqual(calls,['account']);
});
