import assert from 'node:assert/strict';
import {test} from 'node:test';
import {nearestSwipeItem,resolveSwipeItem} from '../src/app/sellers/[id]/swipe-navigation.ts';

test('gallery starts at the selected listing rather than the first shoe',()=>{
  const items=['oreo','lightblaze','spiritain'].map(id=>({id}));
  assert.deepEqual(resolveSwipeItem(items,'lightblaze',0),{id:'lightblaze',index:1});
  assert.deepEqual(resolveSwipeItem(items.toReversed(),'lightblaze',0),{id:'lightblaze',index:1});
  assert.deepEqual(resolveSwipeItem(items,'oreo',2),{id:'oreo',index:0});
});

test('expired auction selection falls to a remaining slide or closes out the count',()=>{
  const items=['oreo','spiritain'].map(id=>({id}));
  assert.deepEqual(resolveSwipeItem(items,'lightblaze',1),{id:'spiritain',index:1});
  assert.deepEqual(resolveSwipeItem(items,'lightblaze',2),{id:'spiritain',index:1});
  assert.equal(resolveSwipeItem([],'lightblaze',1),null);
});

test('counter follows the nearest slide after vertical scroll',()=>{
  assert.equal(nearestSwipeItem([{id:'oreo',distance:330},{id:'lightblaze',distance:50},{id:'spiritain',distance:520}]),'lightblaze');
  assert.equal(nearestSwipeItem([{id:'missing',distance:Infinity}]),null);
});
