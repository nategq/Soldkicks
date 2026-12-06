import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const rows=JSON.parse(read('src/data/dropwatch-reported-releases.json'));
test('reported records are photo-free, reference two domains and have unique style codes',()=>{
  assert.equal(new Set(rows.map(x=>x.sku)).size,rows.length);
  assert.deepEqual([...new Set(rows.map(x=>x.reportedDate.slice(0,7)))],['2027-01','2027-02','2027-03']);
  for(const row of rows){
    assert.deepEqual(Object.keys(row).sort(),['brand','colorway','name','reportedDate','retailUsd','sku','sources']);
    assert.match(row.reportedDate,/^\d{4}-\d{2}(?:-\d{2})?$/);
    assert.match(row.sku,/^[A-Z0-9]+-[A-Z0-9]+$/);
    assert(Number.isInteger(row.retailUsd)&&row.retailUsd>0);
    const links=row.sources.map(([,url])=>new URL(url));
    assert(links.every(u=>u.protocol==='https:'&&!u.username&&!u.password&&!u.hash));
    assert(new Set(links.map(u=>u.hostname)).size>=2);
  }
  assert.equal(rows.find(x=>x.sku==='IX0206-001').reportedDate,'2027-01');
});
test('reported cards cannot emit a product photo, buy button, or a release alert',()=>{
  const src=read('src/components/DropWatchReportedReleases.tsx');
  assert.match(src,/separate from the confirmed calendar/);
  assert.match(src,/day to be confirmed/);
  assert.match(src,/!inCalendar\.has\(row\.sku\)/);
  assert.doesNotMatch(src,/<img\b|<Image\b|<button\b|create.*[Aa]lert|Buy Now|fetch\(/);
});
