import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {addBagEntry,consumePaidBagOrder,groupBag,readBag} from '../src/lib/shopping-bag.ts';

const a='a0000000-0000-4000-8000-000000000001';
const b='b0000000-0000-4000-8000-000000000002';
const c='c0000000-0000-4000-8000-000000000003';
const d='d0000000-0000-4000-8000-000000000004';
const row=(listingId,quantity=1)=>({listingId,quantity});
test('bag restores only valid distinct listing IDs and integer quantities, without pricing or customer info',()=>{
  assert.deepEqual(readBag(JSON.stringify([{...row(a.toUpperCase(),2),unitPriceCents:1,email:'ignored'},row(a,8),row(b,300),row(c,1.5),row('bad',1)])),[row(a,2),row(b,300)]);
  assert.deepEqual(readBag('no json'),[]);
});
test('available quantity caps repeat additions and no item can be added beyond known stock',()=>{
  assert.deepEqual(addBagEntry([row(a)],a,1,2),[row(a,2)]);
  assert.equal(addBagEntry([row(a,2)],a,1,2),null);
  assert.equal(addBagEntry([],b,1,0),null);
  assert.deepEqual(addBagEntry([],b,30,32),[row(b,30)]);
});
test('Official Drops remain separate from an independent seller even when the seller ID is identical',()=>{
  const official={id:a,official:true,sellerId:b,sellerName:'Official'};
  const peer={id:c,official:false,sellerId:b,sellerName:'Peer'};
  const {groups,missing}=groupBag([row(a),row(c),row(d)],[official,peer]);
  assert.equal(groups.length,2);
  assert.equal(groups[0].key,'official');
  assert.equal(groups[1].key,b);
  assert.deepEqual(missing,[row(d)]);
});
test('checkout cancellation leaves bag intact; cleanup requires a matching verified order and removes one purchased pair',()=>{
  const entries=[row(a,2),row(c)];
  assert.equal(consumePaidBagOrder(entries,null,b,a),null);
  assert.equal(consumePaidBagOrder(entries,d+':'+a,b,a),null);
  assert.equal(consumePaidBagOrder(entries,b+':'+c,b,a),null);
  assert.deepEqual(consumePaidBagOrder(entries,b+':'+a,b,a),[row(a),row(c)]);
  const success=readFileSync(new URL('../src/app/checkout/success/page.tsx',import.meta.url),'utf8');
  assert.match(success,/\.eq\('id',order\)\.eq\('buyer_id',user\.id\)/);
  assert.match(success,/orderStripeMode\(ownOrder\)===true/);
  assert.match(success,/paid&&ownOrder\?\.listing_id&&<OrderBagCleanup/);
});

test('same-style size variants stay separate and one size can be added twice',()=>{
  const sizeA='11111111-1111-4111-8111-111111111111';
  const sizeB='22222222-2222-4222-8222-222222222222';
  const one=addBagEntry([],sizeA,1,2);
  const mixed=addBagEntry(one,sizeB,1,1);
  assert.deepEqual(addBagEntry(mixed,sizeA,1,2),[{listingId:sizeA,quantity:2},{listingId:sizeB,quantity:1}]);
  assert.equal(addBagEntry(mixed,sizeB,1,1),null);
});
