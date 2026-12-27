import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {radarPhotoReference} from '../src/lib/dropwatch-radar-photo-policy.ts';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const rows=JSON.parse(read('src/data/dropwatch-reported-releases.json'));
test('reported records remain photo-free and independently sourced; official incomplete windows never invent SKUs',()=>{
  const reported=rows.filter(x=>!x.official),official=rows.filter(x=>x.official);
  assert.equal(new Set(reported.map(x=>x.sku)).size,reported.length);
  assert.deepEqual([...new Set(reported.map(x=>x.reportedDate.slice(0,7)))],['2027-01','2027-02','2027-03']);
  for(const row of reported){
    assert.deepEqual(Object.keys(row).sort(),['brand','colorway','name','reportedDate','retailUsd','sku','sources','voteId']);
    assert.match(row.reportedDate,/^\d{4}-\d{2}(?:-\d{2})?$/);
    assert.match(row.sku,/^[A-Z0-9]+-[A-Z0-9]+$/);
    assert(Number.isInteger(row.retailUsd)&&row.retailUsd>0);
    const links=row.sources.map(([,url])=>new URL(url));
    assert(links.every(u=>u.protocol==='https:'&&!u.username&&!u.password&&!u.hash));
    assert(new Set(links.map(u=>u.hostname)).size>=2);
  }
  assert.equal(official.length,3); // Apex promoted to confirmed feed 2026-12-27
  for(const row of official){
    assert.equal(row.sku,null);assert.ok(!('imageUrl' in row));
    assert.ok(row.reportedDate? /^\d{4}-\d{2}(?:-\d{2})?$/.test(row.reportedDate):row.windowYear&&row.windowLabel);
    assert.ok(row.retailUsd===null||Number.isInteger(row.retailUsd)&&row.retailUsd>0);
    for(const [,url] of row.sources){const u=new URL(url);assert.equal(u.protocol,'https:');assert.ok(['www.reebok.com','corp.asics.com','about.nike.com'].includes(u.hostname));}
  }
  assert.equal(rows.find(x=>x.sku==='IX0206-001'),undefined); // promoted to confirmed feed 2026-12-26
});
test('reported cards can show artwork or approved photos without a buy button or alert',()=>{
  const src=read('src/components/DropWatchReportedReleases.tsx');
  assert.match(src,/separate from confirmed calendar cards/);
  assert.match(src,/day to be confirmed/);
  assert.equal(new Set(rows.map(r=>r.voteId)).size,rows.length);
  assert.ok(rows.every(r=>/^[a-f0-9-]{36}$/.test(r.voteId)));
  assert.match(src,/FootwearCommunityFeedback kind="reported"/);
  assert.match(src,/selectReportedRoadmap/);
  assert.match(src,/listRadarPhotoUrls\(rows\.flatMap\(row=>row\.sku\?/);
  assert.match(src,/<DropWatchRadarVisual\b/);
  assert.doesNotMatch(src,/<button\b|create.*[Aa]lert|Buy Now|fetch\(/);
  const visual=read('src/components/DropWatchRadarVisual.tsx');
  assert.match(visual,/Illustration, not product photo/);
  assert.match(visual,/<svg\b/);
  assert.match(visual,/onLoad=.{0,60}onError=/);
  assert.match(visual,/!showingPhoto&&/);
});

const id='6820a70d-7da8-4de7-82c8-34b500c10a24';
const row={sku:'JF9225-001',brand:'Jordan'};
const catalog={...row,path:'catalog/dropwatch-approved-'+id+'.webp',approved:true,source:'catalog'};
const direct={...row,path:id+'/'+id+'.jpg',approved:true,source:'release'};
test('published exact-style admin uploads outrank opted-in catalog references',()=>{
  assert.deepEqual(radarPhotoReference(row,[catalog]),{bucket:'sneaker-photos',path:catalog.path});
  assert.deepEqual(radarPhotoReference(row,[catalog,{...direct,brand:'Jordan ',sku:'jf9225-001'}]),{bucket:'dropwatch-images',path:direct.path});
});
test('radar lookup refuses similar styles, wrong brands, unapproved rows, raw scans and external photo URLs',()=>{
  for(const mutation of [
    {sku:'JF9225-002'},{brand:'Nike'},{approved:false},
    {path:'catalog/'+id+'.webp'},{path:'scan/'+id+'.webp'},
    {path:'https://www.nike.com/third-party.webp'},{path:'catalog/../dropwatch-approved-'+id+'.webp'},
  ])assert.equal(radarPhotoReference(row,[{...catalog,...mutation}]),null);
  assert.equal(radarPhotoReference(row,[{...direct,path:'uploads/'+id+'.jpg'}]),null);
});
test('ambiguous exact-style provenance fails closed',()=>{
  const alternate={...catalog,path:'catalog/dropwatch-approved-'+id+'.png'};
  assert.equal(radarPhotoReference(row,[catalog,alternate]),null);
});
test('server approval filters and the admin attestation are both required',()=>{
  const resolver=read('src/lib/dropwatch-radar-photos.ts');
  assert.match(resolver,/eq\('published',true\)/);
  assert.match(resolver,/eq\('review_status','approved'\)/);
  assert.match(resolver,/like\('reference_photo_path','catalog\/dropwatch-approved-%'\)/);
  assert.doesNotMatch(resolver,/stockx|rss_auto|sneakerdb_image|public_smartscan|smartscan_verified_angles/i);
  const admin=read('src/app/admin/catalog/page.tsx');
  assert.match(admin,/form\.get\('photo_rights'\)!=='on'/);
  assert.match(admin,/form\.get\('dropwatch_photo_rights'\)==='on'\?'dropwatch-approved-'/);
});
