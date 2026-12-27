import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {evaluateCatalogMutation} from '../src/lib/smartscan-catalog-admin-policy.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const locked={verified_by_admin:true,review_status:'approved',style_code:'DD1391-101',
  reference_photo_path:'catalog/x.jpg',embedding_model:'openai/clip-vit-base-patch32'};
const plain={verified_by_admin:false,review_status:'pending',style_code:'DD1391-101',
  reference_photo_path:null,embedding_model:null};
const unlock={unlockVerified:true,unlockReason:'Correcting verified colorway name'};

test('locked rows require unlock plus a reason for any mutation',()=>{
  for(const action of ['save','approve','reject','delete']){
    assert.equal(evaluateCatalogMutation({action,previous:locked,typedStyleCode:'DD1391-101'}).ok,false,action);
    assert.equal(evaluateCatalogMutation({action,previous:locked,unlockVerified:true,unlockReason:'short',typedStyleCode:'DD1391-101'}).ok,false,action);
    assert.equal(evaluateCatalogMutation({action,previous:locked,...unlock,typedStyleCode:'DD1391-101'}).ok,true,action);
  }
  assert.equal(evaluateCatalogMutation({action:'save',previous:plain}).ok,true);
});

test('identity change clears the lock and forces pending, even on approve',()=>{
  const decision=evaluateCatalogMutation({action:'approve',previous:locked,...unlock,
    identityChanged:true,hasReplacementPhoto:true,hasReplacementVector:true});
  assert.deepEqual(decision,{ok:true,locked:true,clearVerified:true,forcePending:true});
  const noChange=evaluateCatalogMutation({action:'approve',previous:locked,...unlock});
  assert.equal(noChange.clearVerified,false);
  assert.equal(noChange.forcePending,false);
});

test('replacement-reference guards apply outside the sandbox too',()=>{
  assert.equal(evaluateCatalogMutation({action:'save',previous:{...plain,reference_photo_path:'catalog/x.jpg'},
    identityChanged:true}).ok,false);
  assert.equal(evaluateCatalogMutation({action:'save',previous:{...plain,embedding_model:'openai/clip-vit-base-patch32'},
    hasReplacementPhoto:true,hasReplacementVector:false}).ok,false);
  assert.equal(evaluateCatalogMutation({action:'save',previous:plain,identityChanged:true}).ok,true);
});

test('deleting approved or locked rows requires the typed style code',()=>{
  const approved={...plain,review_status:'approved'};
  assert.equal(evaluateCatalogMutation({action:'delete',previous:approved}).ok,false);
  assert.equal(evaluateCatalogMutation({action:'delete',previous:approved,typedStyleCode:'dd1391-101'}).ok,true);
  assert.equal(evaluateCatalogMutation({action:'delete',previous:plain}).ok,true);
  assert.equal(evaluateCatalogMutation({action:'delete',previous:plain,sandbox:true}).ok,false);
});

test('admin page wires the policy and audit writes',()=>{
  const page=read('src/app/admin/catalog/page.tsx');
  assert.match(page,/evaluateCatalogMutation/);
  assert.match(page,/select\('[^']*verified_by_admin/);
  assert.match(page,/name="unlock_verified"/);
  assert.match(page,/name="unlock_reason"/);
  assert.match(page,/name="confirm_style_code"/);
  assert.match(page,/verified_by_admin:false/);
  assert.ok((page.match(/writeCatalogAudit\(/g)??[]).length>=5);
  // Locked mutations audit (required) before the catalog write.
  assert.ok(page.indexOf("action:'unlock_'+action")<page.indexOf(".from('sneaker_catalog').update(update)"));
});

test('audit release candidate is service-role only and append-only',()=>{
  const sql=read('supabase/release-candidates/soldkicks-smartscan-catalog-audit.sql');
  assert.match(sql,/create table if not exists public\.smartscan_catalog_audit/);
  assert.match(sql,/revoke all on public\.smartscan_catalog_audit from public, anon, authenticated/);
  assert.match(sql,/grant select, insert on public\.smartscan_catalog_audit to service_role/);
  assert.doesNotMatch(sql,/grant[^;]*(update|delete)[^;]*smartscan_catalog_audit/i);
  assert.match(sql,/NOT APPLIED/);
});
