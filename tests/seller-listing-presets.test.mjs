import assert from 'node:assert/strict';
import test from 'node:test';
import {attachListingShipping,defaultShippingPresets,draftPairDescription,parseShippingPreset,readListingShipping,shippingText} from '../src/lib/seller-listing-presets.ts';

test('the default promises only dispatch, not an unverified carrier date',()=>{
  assert.deepEqual(defaultShippingPresets,{dispatch:'standard',delivery:'tracking'});
  assert.deepEqual(shippingText(defaultShippingPresets),{dispatch:'1–2 business days',delivery:null});
});
test('a selected seller estimate stays separate and strips only its trailing marker',()=>{
  const preset={dispatch:'fast',delivery:'tracked-1-3'};
  const existing='Official Colorway:\nWhite / Black\n\nAbout This Pair:\nActual notes.';
  assert.deepEqual(readListingShipping(attachListingShipping(existing,preset)),{description:existing,shipping:preset});
  assert.deepEqual(shippingText(preset),{dispatch:'Same or next business day',delivery:'1–3 business days after dispatch'});
});
test('never interprets invalid presets or drops legacy listing data',()=>{
  const original='Seller notes.\n\nSoldKicks seller dispatch preset: fast/guaranteed';
  assert.deepEqual(readListingShipping(original),{description:original,shipping:null});
  assert.equal(parseShippingPreset('some-other-value','tracking'),null);
  assert.ok(attachListingShipping('x'.repeat(2000),defaultShippingPresets).length<=2000);
});
test('description drafts use only known product fields and do not assume condition, contents or delivery',()=>{
  const draft=draftPairDescription({brand:'Jordan',model:'Air Jordan 6',sku:'CT8529-108',colorway:'White / Black'});
  assert.match(draft,/White \/ Black.*CT8529-108/);
  assert.doesNotMatch(draft,/new|lace|box|delivery/i);
  assert.equal(draftPairDescription({brand:'Nike',model:'',sku:'',colorway:''}),'');
});
