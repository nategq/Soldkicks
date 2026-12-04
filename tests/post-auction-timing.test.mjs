import assert from 'node:assert/strict';
import test from 'node:test';
import {auctionDurationPresets,readAuctionTiming} from '../src/app/sell/post/auction-timing.ts';

const fields=values=>{
  const form=new FormData();
  for(const [name,value] of Object.entries(values)) form.set(name,value);
  return form;
};
const current=new Date(2028,1,1,12,0);

test('all five duration buttons send seconds and leave an immediate auction unscheduled',()=>{
  assert.deepEqual(auctionDurationPresets.map(p=>[p.label,p.seconds]),
    [['30s',30],['1h',3600],['5h',18000],['24h',86400],['7d',604800]]);
  for(const {seconds} of auctionDurationPresets){
    assert.deepEqual(readAuctionTiming(fields({duration_seconds:seconds}),current),{payload:{duration_seconds:seconds}});
  }
});

test('custom conversions use whole units and honor the 30-second to 7-day range',()=>{
  const custom=(amount,unit)=>readAuctionTiming(fields({
    duration_seconds:'custom',auction_custom_duration:amount,auction_custom_unit:unit,
  }),current);
  assert.deepEqual(custom(30,'seconds'),{payload:{duration_seconds:30}});
  assert.deepEqual(custom(2,'minutes'),{payload:{duration_seconds:120}});
  assert.deepEqual(custom(12,'hours'),{payload:{duration_seconds:43200}});
  assert.deepEqual(custom(7,'days'),{payload:{duration_seconds:604800}});
  for(const invalid of [custom(29,'seconds'),custom(8,'days'),custom(1.5,'hours'),custom(30,'invalid')]) assert.ok(invalid.error);
});

test('checked scheduling converts device-local time to ISO and rejects invalid/past values',()=>{
  const schedule=time=>readAuctionTiming(fields({
    duration_seconds:'3600',schedule_auction:'on',auction_publish_local:time,
  }),current);
  assert.deepEqual(schedule('2028-02-01T12:05'),{payload:{
    duration_seconds:3600,publish_at:new Date(2028,1,1,12,5).toISOString(),
  }});
  for(const invalid of ['','2028-02-01T12:00','2028-02-01T11:59','2028-02-31T16:00','2028-02-01T12:05Z']){
    assert.ok(schedule(invalid).error);
  }
});
