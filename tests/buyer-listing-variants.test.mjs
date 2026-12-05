import test from 'node:test';
import assert from 'node:assert/strict';
import {buyableVariants,selectedVariant,availableQuantity} from '../src/lib/buyer-listing-variants.ts';

const id=(tail)=>'3a14d20c-3392-40de-bf67-0000000000'+tail;
const item=(overrides={})=>({listing_id:id('01'),listing_group_id:id('09'),us_size:10,size_system:'US',footwear_sizing:'mens',price_cents:12300,available_units:4,...overrides});

test('hide out-of-stock and mismatched sizes, sort and retain each size price',()=>{
  const options=buyableVariants([
    item(),item({listing_id:id('02'),us_size:9,available_units:2,price_cents:10100}),
    item({listing_id:id('03'),us_size:11,available_units:0}),
    item({listing_id:id('04'),us_size:12,listing_group_id:id('99')}),
    item({listing_id:id('05'),us_size:9,price_cents:11000}),
    item({listing_id:id('06'),us_size:9.5,price_cents:NaN}),null,
  ],id('09'));
  assert.deepEqual(options.map(x=>[x.us_size,x.price_cents,x.available_units]),[[9,10100,2],[10,12300,4]]);
});

test('deep-linked or currently selected size is used, then available sibling replaces stale choice',()=>{
  const original=item();
  const sibling=item({listing_id:id('02'),us_size:9,available_units:2});
  assert.equal(selectedVariant([sibling,original],null,original.listing_id),original);
  assert.equal(selectedVariant([sibling,original],sibling.listing_id,original.listing_id),sibling);
  assert.equal(selectedVariant([sibling],original.listing_id,original.listing_id),sibling);
  assert.equal(selectedVariant([],null,original.listing_id),null);
});

test('quantity is constrained, with no fractional or invalid checkout quantity',()=>{
  assert.equal(availableQuantity(4,item()),4);
  assert.equal(availableQuantity(50,item()),4);
  for(const q of [NaN,Infinity,3.14,0,-12])assert.equal(availableQuantity(q,item()),1);
  assert.equal(availableQuantity(3,null),1);
  assert.equal(availableQuantity(4,item({price_cents:600000})),1);
});

test('keeps the same number in both footwear ladders and does not convert EU sizes',()=>{
  const men=item();
  const women=item({listing_id:id('02'),footwear_sizing:'womens',price_cents:15000});
  const european=item({listing_id:id('03'),footwear_sizing:'womens',size_system:'EU',us_size:42.5});
  const legacy=item({listing_id:id('04'),footwear_sizing:null,us_size:9});
  const options=buyableVariants([women,european,men,legacy],id('09'));
  assert.deepEqual(options,[men,european,women]);
  assert.equal(selectedVariant(options,women.listing_id,men.listing_id),women);
});

test('keeps valid Preview category metadata and supports an older response without it',()=>{
  const kids=item({us_size:6,footwear_sizing:null,footwear_category:'kids'});
  const mislabeled=item({listing_id:id('04'),us_size:6,footwear_sizing:'mens',footwear_category:'kids'});
  const legacy=item({listing_id:id('02'),us_size:9});
  const unknown=item({listing_id:id('03'),us_size:10,footwear_category:'invented'});
  assert.deepEqual(buyableVariants([legacy,unknown,kids,mislabeled],id('09')),[kids,legacy]);
});
