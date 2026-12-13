import assert from 'node:assert/strict';
import test from 'node:test';
import {sellerInventoryHref,sellerInventoryView} from '../src/lib/seller-inventory-view.ts';

const listing=(id,listing_type,brand,model_name,style_code_sku)=>Object.freeze({id,listing_type,brand,model_name,style_code_sku});
const rows=Object.freeze([
  listing('live','live_auction','Nike','Dunk Low','DD1391'),
  listing('buy','buy_now','Nike','Air Max','DX1234'),
  listing('bids','timed_auction','Jordan','Retro High','DZ5485'),
]);

test('seller inventory isolates each mode and counts actual search matches',()=>{
  const result=sellerInventoryView(rows,'buy_now',' nike   dx1234 ');
  assert.equal(result.active,'buy_now');
  assert.equal(result.search,'nike   dx1234');
  assert.deepEqual(result.listings.map(item=>item.id),['buy']);
  assert.deepEqual(result.summary.map(item=>item.count),[1,1,0,0]);
  assert.deepEqual(sellerInventoryView(rows,'timed_auction','retro').listings.map(item=>item.id),['bids']);
  assert.deepEqual(sellerInventoryView(rows,'live_auction','Dunk').listings.map(item=>item.id),['live']);
});

test('malformed search parameters and unknown mode safely fall back to all',()=>{
  const result=sellerInventoryView(rows,['buy_now'],['nike']);
  assert.equal(result.active,'all');
  assert.equal(result.search,'');
  assert.deepEqual(result.listings,rows);
  assert.equal(sellerInventoryView(rows,'unknown','z'.repeat(100)).search.length,80);
  assert.equal(sellerInventoryHref('buy_now','A&B'),'/sell?view=listings&mode=buy_now&q=A%26B#inventory');
});
