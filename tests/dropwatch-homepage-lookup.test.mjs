import test from 'node:test';
import assert from 'node:assert/strict';
import {isTransientHomepageLookupError,withHomepageLookup,homepageLookupTimeoutMs} from '../src/lib/dropwatch-homepage-lookup.ts';

test('homepage first-page read retries one transient timeout with a new six-second signal',async()=>{
  const signals=[];let attempts=0;
  const result=await withHomepageLookup(async signal=>{
    signals.push(signal);attempts++;
    if(attempts===1)throw {code:'',message:'AbortError: The operation was aborted due to timeout'};
    return ['published fixture'];
  },true);
  assert.equal(homepageLookupTimeoutMs,6000);
  assert.deepEqual(result,['published fixture']);
  assert.equal(attempts,2);assert.notEqual(signals[0],signals[1]);
});
test('non-first page or permission/schema errors never trigger retry; second timeout fails closed',async()=>{
  for(const [error,firstPage,expected] of [
    [{name:'TimeoutError'},false,1],
    [{code:'42501',message:'permission denied or timeout'},true,1],
    [{code:'PGRST204',message:'column unavailable'},true,1],
    [{status:429,message:'timeout'},true,1],
    [{code:'57014',message:'cancelled'},true,2],
  ]){
    let attempts=0;
    await assert.rejects(withHomepageLookup(async()=>{attempts++;throw error},firstPage));
    assert.equal(attempts,expected);
  }
  assert.equal(isTransientHomepageLookupError({status:503}),true);
  assert.equal(isTransientHomepageLookupError({status:401,message:'network error'}),false);
});
