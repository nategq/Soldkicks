import assert from 'node:assert/strict';
import test from 'node:test';
import {selectReportedRoadmap} from '../src/lib/dropwatch-reported-calendar.ts';
import approved from '../src/data/dropwatch-approved.json' with {type:'json'};
import reported from '../src/data/dropwatch-reported-releases.json' with {type:'json'};
const today='2026-12-22';
test('reviewed first-party feed provides unique style/day/MSRP facts for current and January 2027 without fake dates or times',()=>{
  const rows=approved.filter(x=>x.release_date>=today);
  assert.equal(rows.length,12);
  assert.equal(new Set(rows.map(x=>x.brand.toLowerCase()+'|'+x.style_code_sku)).size,12);
  assert.deepEqual([...new Set(rows.map(x=>x.brand))].sort(),['ASICS','Jordan','New Balance','Nike']);
  assert.ok(rows.every(x=>x.style_code_sku&&x.retail_price_cents>0&&x.source_url.startsWith('https:')&&x.release_at===null));
  assert.ok(rows.some(x=>x.release_date==='2027-01-05'));
});
test('roadmap preserves actual date precision, unknown SKU, reported February/March and late-2027 window; duplicate confirmed SKUs omitted',()=>{
  const rows=selectReportedRoadmap(reported,today,[]);
  assert.equal(rows.length,9);
  assert.ok(rows.some(x=>x.reportedDate==='2027-02-13'));
  assert.ok(rows.some(x=>x.reportedDate==='2027-03-13'));
  assert.equal(rows.at(-1).windowLabel,'Fall 2027');assert.equal(rows.at(-1).reportedDate,null);
  assert.equal(rows.find(x=>x.name==='Nike Apex').sku,null);
  assert.equal(selectReportedRoadmap(reported,today,['jf9225-001']).some(x=>x.sku==='JF9225-001'),false);
  assert.equal(selectReportedRoadmap(reported,today,[],'asics').length,1);
});
