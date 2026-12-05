import assert from 'node:assert/strict';
import test from 'node:test';
import {isListingFootwearCategory,postedFootwearRange,suggestListingFootwearCategory} from '../src/lib/listing-footwear-category.ts';

test('scanner suggests explicit box/model markers without inferring from numbers',()=>{
  assert.equal(suggestListingFootwearCategory('Air Jordan 4 WMNS'),'women');
  assert.equal(suggestListingFootwearCategory('Nike Dunk (W)'),'women');
  assert.equal(suggestListingFootwearCategory('Jordan 1 (GS)'), 'kids');
  assert.equal(suggestListingFootwearCategory('Nike', 'US 6Y'), 'kids');
  assert.equal(suggestListingFootwearCategory('New Balance 550 Men’s'),'men');
  assert.equal(suggestListingFootwearCategory('Unisex Adidas Campus'), 'unisex');
  assert.equal(suggestListingFootwearCategory('Nike Air Force 1', 'US 6'), null);
  assert.equal(suggestListingFootwearCategory('Nike WMNS', 'GS'), null);
});
test('category contract and exact native GS ranges stay distinct from adults',()=>{
  for(const value of ['men','women','unisex','kids'])assert(isListingFootwearCategory(value));
  for(const value of ['youth','mens','guess',null])assert(!isListingFootwearCategory(value));
  assert.deepEqual(postedFootwearRange('US','youth'),{min:4,max:7});
  assert.deepEqual(postedFootwearRange('EU','youth'),{min:36,max:40});
  assert.deepEqual(postedFootwearRange('US','mens'),{min:4,max:16});
});
