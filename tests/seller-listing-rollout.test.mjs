import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const root=new URL('../',import.meta.url);
const read=path=>readFileSync(new URL(path,root),'utf8');
const form=read('src/app/sell/post/form.tsx');
const page=read('src/app/sell/post/page.tsx');
const server=read('src/app/api/listings/route.ts');

test('five sections opt in at the verified seller route, preserving the existing scan callbacks',()=>{
  assert.deepEqual([...form.matchAll(/<ListingStep number=\{(\d)\}/g)].map(match=>Number(match[1])),[1,2,3,4,5]);
  assert.match(page,/seller\.seller_verified\?<ListingForm guided/);
  assert.match(form,/<SmartScan onMatch=\{applyScan\} onManual=\{manualEntry\}/);
  assert.match(form,/applyScan\(match,photo\);studio\.onScannerClose\(\);\}\}>Use for Live Queue/);
  assert.match(form,/seller-tools#listing-check/);
});

test('guided posts send ordered photos and disclosures, while server validates before writes',()=>{
  assert.match(form,/photos:photoPaths/);
  assert.match(form,/photo_slots:photoSlots/);
  assert.match(form,/listing_condition_detail:'b-grade'/);
  assert.match(form,/footwear_category:'kids'/);
  assert.ok(server.indexOf('const error=validateListingPhotoSlots(')<server.indexOf('const bucket=client.storage'));
  assert.match(form,/attachListingShipping\(formatted,shipping\)/);
  assert.match(form,/Estimated payout/);
  assert.match(form,/Before Stripe processing/);
});
