import assert from 'node:assert/strict';
import test from 'node:test';
import {selectReportedRoadmap,reportedVotePayload} from '../src/lib/dropwatch-reported-calendar.ts';
import approved from '../src/data/dropwatch-approved.json' with {type:'json'};
import reported from '../src/data/dropwatch-reported-releases.json' with {type:'json'};
const today='2026-12-22';
test('reviewed first-party feed provides unique style/day/MSRP facts for current and January 2027 without fake dates or times',()=>{
  const rows=approved.filter(x=>x.release_date>=today);
  assert.equal(rows.length,29);
  assert.equal(new Set(rows.map(x=>x.brand.toLowerCase()+'|'+x.style_code_sku)).size,29);
  assert.deepEqual([...new Set(rows.map(x=>x.brand))].sort(),['ASICS','Jordan','New Balance','Nike','PUMA']);
  assert.ok(rows.every(x=>x.style_code_sku&&x.retail_price_cents>0&&x.source_url.startsWith('https:')&&(x.release_at===null||!Number.isNaN(Date.parse(x.release_at)))));
  assert.ok(rows.some(x=>x.release_date==='2027-01-05'));
  assert.ok(rows.some(x=>x.release_date==='2027-01-29'));
});
test('roadmap preserves actual date precision, unknown SKU, reported February/March and late-2027 window; duplicate confirmed SKUs omitted',()=>{
  const rows=selectReportedRoadmap(reported,today,[]);
  assert.equal(rows.length,14);
  assert.ok(rows.some(x=>x.reportedDate==='2027-02-13'));
  assert.ok(rows.some(x=>x.reportedDate==='2027-03-13'));
  assert.equal(rows.at(-1).windowLabel,'Fall 2027');assert.equal(rows.at(-1).reportedDate,null);
  assert.equal(rows.some(x=>x.name==='Nike Apex'),false); // promoted to confirmed feed 2026-12-27
  assert.equal(selectReportedRoadmap(reported,today,['jf9225-001']).some(x=>x.sku==='JF9225-001'),false);
  assert.equal(selectReportedRoadmap(reported,today,[],'asics').length,1);
});

test('reported vote identity stays stable when a tentative date changes and expires against documented window',()=>{
  const snapshot=[{brand:'Nike',name:'Fixture',sku:null,colorway:null,reportedDate:'2027-02',retailUsd:null,sources:[],voteId:'045c658a-fb26-4afc-8ce0-a4b67bf8bee4'}];
  assert.deepEqual(reportedVotePayload(snapshot,'2026-12-22',[]),[{id:snapshot[0].voteId,brand:'Nike',sku:null,expires_on:'2027-02-28'}]);
  const changed=reportedVotePayload([{...snapshot[0],reportedDate:'2028-02'}],'2026-12-22',[]);
  assert.equal(changed[0].id,snapshot[0].voteId);assert.equal(changed[0].expires_on,'2028-02-29');
  assert.throws(()=>reportedVotePayload([{...snapshot[0],voteId:undefined}],'2026-12-22',[]),/permanent reported vote ID/);
});
