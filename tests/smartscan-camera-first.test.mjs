import test from 'node:test';
import assert from 'node:assert/strict';
import {marketValueDisplay} from '../src/lib/smartscan-market-value.mjs';
import {normalizeFootwearCategory,categoryLabel,releaseDateLabel,confidenceReason,nextScanAngle,combineAngleScores,seedQueueReadiness} from '../src/lib/smartscan-camera-first.mjs';
import {readFileSync} from 'node:fs';

const now=Date.parse('2026-12-26T00:00:00Z');
test('market value: own completed sales only, labelled, median',()=>{
  const v=marketValueDisplay([
    {source:'soldkicks_completed_sale',amountCents:10000,soldAt:'2026-12-20'},
    {source:'soldkicks_completed_sale',amountCents:14000,soldAt:'2026-12-22'},
    {source:'ai_estimate',amountCents:99900,soldAt:'2026-12-22'},
  ],now);
  assert.equal(v.available,true); assert.equal(v.medianCents,10000);
  assert.match(v.label,/Not original retail/); assert.match(v.label,/not an authenticity/);
});
test('market value: stale or absent suppressed, single sale labelled',()=>{
  assert.equal(marketValueDisplay([{source:'soldkicks_completed_sale',amountCents:10000,soldAt:'2026-01-01'}],now).available,false);
  assert.equal(marketValueDisplay([],now).label,'Market value unavailable');
  assert.match(marketValueDisplay([{source:'soldkicks_completed_sale',amountCents:10000,soldAt:'2026-12-25'}],now).label,/single sale/);
});
test('category never guessed; release date validated',()=>{
  assert.equal(normalizeFootwearCategory('Boots'),'boots');
  assert.equal(normalizeFootwearCategory('Jordan 1'),null);
  assert.equal(categoryLabel(null),'Unverified');
  assert.equal(releaseDateLabel('2027-01-09','DropWatch'),'2027-01-09 (DropWatch)');
  assert.equal(releaseDateLabel('soon'),'Unverified');
});
test('confidence reasons + multi-angle guidance',()=>{
  assert.equal(confidenceReason({method:'barcode'}),'Matched by barcode');
  assert.equal(confidenceReason({method:'visual',alternatives:2}),'Similar styles — pick yours');
  assert.match(nextScanAngle({confidence:'possible',anglesTried:['side profile']}).prompt,/heel/);
  assert.equal(nextScanAngle({confidence:'exact'}),null);
  assert.equal(nextScanAngle({confidence:'possible',declined:true}),null);
});
test('angle scores combine best-per-identity',()=>{
  assert.deepEqual(combineAngleScores([[{id:'a',score:.8},{id:'b',score:.9}],[{id:'a',score:.95}]]).map(r=>r.id),['a','b']);
});
test('seed queue readiness: attested+rights only, held reasons',()=>{
  const q=seedQueueReadiness([
    {id:'1',styleCode:'DD1391-101',verified:true,attestedPhoto:true,rights:['catalog_display','derived_embedding']},
    {id:'2',styleCode:'X',verified:true,attestedPhoto:false,rights:[]},
    {id:'3',styleCode:'Y',verified:true,attestedPhoto:true,rights:['catalog_display','derived_embedding'],alreadyIndexed:true},
  ]);
  assert.equal(q.readyCount,1); assert.equal(q.heldCount,2);
});
test('catalog select includes taxonomy columns now live in production',()=>{
  const src=readFileSync(new URL('../src/lib/public-smartscan-entry.ts',import.meta.url),'utf8');
  const fields=src.match(/scanCatalogFields='([^']+)'/)?.[1].split(',')??[];
  assert.ok(fields.includes('footwear_category'));
  assert.ok(fields.includes('release_date'));
  assert.match(src,/category:row\.footwear_category\?\?null/);
  assert.match(src,/releaseDate:row\.release_date\?\?null/);
});
