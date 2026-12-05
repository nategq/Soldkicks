import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalogVector,coverageRatio,parseLearningStats} from '../src/app/admin/catalog/learning-report.ts';
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');

test('community metric rendering omits input payloads and labels empty samples accurately',()=>{
 const m=parseLearningStats({positive:8,negative:2,corrections:6,reviewed:3,mismatches:[
  {original_catalog_id:'a',selected_catalog_id:'b',reports:5,client:'never exposed'},
  {original_catalog_id:'a',selected_catalog_id:null,reports:5},
 ],raw_embeddings:['never exposed']});
 assert.deepEqual(m,{positive:8,negative:2,corrections:6,reviewed:3,mismatches:[{original_catalog_id:'a',selected_catalog_id:'b',reports:5}]});
 assert.equal(coverageRatio(m.positive,m.negative),80);
 assert.equal(coverageRatio(0,0),null);
 assert.equal(parseLearningStats({}),null);
});
test('vector inspection only accepts finite 512-dimensional reference embeddings',()=>{
 const valid=Array.from({length:512},(_,i)=>i/5000);
 assert.deepEqual(catalogVector(JSON.stringify(valid)),valid);
 assert.equal(catalogVector([1,2,3]),null);
 assert.equal(catalogVector(Array(512).fill(Infinity)),null);
 assert.equal(catalogVector('['.repeat(16001)),null);
});
test('new admin write paths are gated and duplicate staging has no existing catalog writes',()=>{
 const page=read('../src/app/admin/catalog/page.tsx');
 const sql=read('../supabase/sandbox-migrations/20261205110000_smartscan_admin_merge_drafts.sql');
 assert.match(page,/await authorize\(\);\s+if\(!learningSandbox\(\)\)/);
 assert.match(page,/verified_identity/);
 assert.match(page,/Permanent deletion is disabled/);
 assert.match(sql,/insert into public\.smartscan_catalog_merge_drafts/i);
 assert.match(sql,/canonical_row\.review_status<>'approved'/i);
 assert.match(sql,/revoke all.*from public,anon,authenticated/i);
 assert.doesNotMatch(sql,/\b(update|delete from|insert into|truncate table|drop table)\s+public\.sneaker_catalog\b/i);
});

test('the approved duplicate can be resolved by a reversible alias, not deletion',()=>{
 const sql=readFileSync(new URL('../supabase/sandbox-migrations/20261205111000_smartscan_catalog_aliases.sql',import.meta.url),'utf8');
 assert.match(sql,/smartscan_stage_catalog_merge\(item.duplicate_catalog_id,item.canonical_catalog_id,item.rationale\)/);
 assert.match(sql,/update public.smartscan_catalog_aliases set enabled=false/);
 assert.doesNotMatch(sql,/delete from|update public.sneaker_catalog|drop table|truncate table/i);
});
