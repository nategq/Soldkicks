import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {listingPhotoCount} from '../src/lib/listing-photos.ts';

test('the listing form offers collapsible, optional photo tips without changing the one-photo minimum or Studio',()=>{
  const form=readFileSync(new URL('../src/app/sell/post/form.tsx',import.meta.url),'utf8');
  const tips=form.match(/\{!studio&&<details[\s\S]*?Optional photo tips[\s\S]*?<\/details>\}/)?.[0];
  assert.ok(tips);
  assert.match(tips,/One clear photo of the actual pair is enough to publish/);
  assert.match(tips,/wear, scuffs or damage/);
  assert.doesNotMatch(tips,/<details[^>]*\bopen\b|<input|<button|\brequired\b/);
  assert.deepEqual(listingPhotoCount,{min:1,max:8});
  assert.match(form,/photoCount<listingPhotoCount\.min\|\|photoCount>listingPhotoCount\.max/);
  assert.match(form,/type="file" accept="image\/jpeg,image\/png,image\/webp" multiple/);
});
