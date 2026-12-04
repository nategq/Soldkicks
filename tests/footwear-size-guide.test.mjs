import assert from 'node:assert/strict';
import test from 'node:test';
import {shoeSizeGuide} from '../src/lib/footwear-sizing.ts';
import {formattedFootwearSize} from '../src/lib/market.ts';

test('size labels are independent of the exact stored number and system',()=>{
  assert.equal(formattedFootwearSize(10.5,'US','mens'),'US Men’s 10.5');
  assert.equal(formattedFootwearSize(10.5,'US','womens'),'US Women’s 10.5');
  assert.equal(formattedFootwearSize(41,'EU','womens'),'EU Women’s 41');
  assert.equal(formattedFootwearSize(10.5,'US',null),'US 10.5');
});
test('conversion guides differ by brand and never assign an unknown brand',()=>{
  assert.equal(shoeSizeGuide(' Air Jordan ').difference,1.5);
  assert.equal(shoeSizeGuide('New Balance').difference,1.5);
  assert.equal(shoeSizeGuide('adidas').difference,1);
  assert.equal(shoeSizeGuide('Unknown'),null);
});
