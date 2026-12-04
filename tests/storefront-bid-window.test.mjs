import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {storefrontBidWindow,maxStorefrontBidSeconds} from '../src/lib/storefront-bid-window.ts';

const now=Date.parse('2026-12-04T17:00:00.123Z');

test('immediate and offline listings get the intended timer with no extensions',()=>{
  assert.deepEqual(storefrontBidWindow(30,undefined,now),{
    startsAt:'2026-12-04T17:00:00.123Z',endsAt:'2026-12-04T17:00:30.123Z',
  });
  const scheduled=storefrontBidWindow(maxStorefrontBidSeconds,'2027-01-01T12:00:00.000Z',now);
  assert.equal(scheduled.endsAt,'2027-01-08T12:00:00.000Z');
});

test('server rejects under 30 seconds, over seven days, partial seconds, and invalid schedules',()=>{
  for(const duration of [0,29,604801,30.5,Infinity,NaN])
    assert.throws(()=>storefrontBidWindow(duration,undefined,now),/30 seconds/);
  for(const start of ['2026-12-04T16:59:00.000Z','not a date','2026-12-04T17:00:00.123Z'])
    assert.throws(()=>storefrontBidWindow(30,start,now),/future/);
});
