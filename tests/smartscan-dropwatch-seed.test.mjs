import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  CATALOG_REFERENCE_PREPROCESS,catalogPreprocessAccepted,preprocessVersionForMode,
  rightsSurfacesCoverSeeding,selectSeedCandidates,smartScanSeedingEnabled,
  validateSeedAttestation,
} from '../src/lib/smartscan-seed-policy.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const release=(over={})=>({id:'r1',brand:'Nike',style_code_sku:'DD1391-101',published:true,
  image_path:'releases/dd1391.jpg',image_url:null,stockx_image_url:null,...over});
const attestation={exactSkuVerified:true,rightsSurfaces:['catalog_display','derived_embedding'],
  rightsBasis:'Admin-owned photo, written permission on file',attribution:null,reviewerId:'admin-1'};

test('seeding gate is closed by default',()=>{
  assert.equal(smartScanSeedingEnabled({}),false);
  assert.equal(smartScanSeedingEnabled({SMARTSCAN_CATALOG_SEEDING:'on'}),false);
  assert.equal(smartScanSeedingEnabled({SMARTSCAN_CATALOG_SEEDING:'enabled'}),true);
});

test('permission must cover catalog display and derived embedding',()=>{
  assert.equal(rightsSurfacesCoverSeeding(['dropwatch_display']),false);
  assert.equal(rightsSurfacesCoverSeeding(['catalog_display']),false);
  assert.equal(rightsSurfacesCoverSeeding(['catalog_display','derived_embedding','dropwatch_display']),true);
  assert.ok(validateSeedAttestation({...attestation,rightsSurfaces:['dropwatch_display']}).length>0);
  assert.ok(validateSeedAttestation({...attestation,exactSkuVerified:false}).length>0);
  assert.ok(validateSeedAttestation({...attestation,rightsBasis:' '}).length>0);
  assert.deepEqual(validateSeedAttestation(attestation),[]);
});

test('external URLs and unpublished releases are excluded',()=>{
  const {eligible,held}=selectSeedCandidates({catalog:[],releases:[
    release({id:'ext',image_path:null,stockx_image_url:'https://example.invalid/x.jpg'}),
    release({id:'rss',image_path:null,image_url:'https://example.invalid/y.jpg'}),
    release({id:'draft',published:false}),
    release({id:'none',image_path:null}),
  ]});
  assert.equal(eligible.length,0);
  assert.deepEqual(Object.fromEntries(held.map(h=>[h.releaseId,h.reason])),{
    ext:'external_url_excluded',rss:'external_url_excluded',
    draft:'unpublished_release',none:'no_admin_uploaded_photo'});
});

test('unattested admin uploads are held; attested ones insert as pending',()=>{
  const heldOnly=selectSeedCandidates({catalog:[],releases:[release()]});
  assert.deepEqual(heldOnly.held,[{releaseId:'r1',reason:'awaiting_permission_attestation'}]);
  const {eligible,held}=selectSeedCandidates({catalog:[],releases:[release()],
    attestations:{r1:attestation}});
  assert.equal(held.length,0);
  assert.equal(eligible[0].action,'insert_pending');
  assert.equal(eligible[0].catalogId,null);
});

test('ambiguity holds instead of guessing',()=>{
  const dupCatalog=[{id:'c1',brand:'Nike',style_code:'DD1391-101',review_status:'pending'},
    {id:'c2',brand:'nike',style_code:'dd1391-101',review_status:'pending'}];
  assert.equal(selectSeedCandidates({catalog:dupCatalog,releases:[release()],
    attestations:{r1:attestation}}).held[0].reason,'ambiguous_catalog_match');
  const twoPhotos=selectSeedCandidates({catalog:[],releases:[release(),release({id:'r2',image_path:'releases/other.jpg'})],
    attestations:{r1:attestation,r2:attestation}});
  assert.equal(twoPhotos.eligible.length,0);
  assert.ok(twoPhotos.held.every(h=>h.reason==='ambiguous_multiple_photos'));
});

test('approved, locked, and already-indexed records are never overwritten',()=>{
  const base={id:'c1',brand:'Nike',style_code:'DD1391-101'};
  const cases=[
    [{...base,review_status:'approved',verified_by_admin:true},'locked_catalog_record'],
    [{...base,review_status:'approved',verified_by_admin:false},'approved_catalog_record'],
    [{...base,review_status:'pending',reference_photo_path:'catalog/x.jpg',embedding_model:'openai/clip-vit-base-patch32'},'already_indexed'],
  ];
  for(const [row,reason] of cases){
    const {eligible,held}=selectSeedCandidates({catalog:[row],releases:[release()],
      attestations:{r1:attestation}});
    assert.equal(eligible.length,0,reason);
    assert.equal(held[0].reason,reason);
  }
  const attach=selectSeedCandidates({catalog:[{...base,review_status:'pending'}],
    releases:[release()],attestations:{r1:attestation}});
  assert.equal(attach.eligible[0].action,'attach_to_pending');
  assert.equal(attach.eligible[0].catalogId,'c1');
});

test('preprocess versions are explicit and catalog references require center crop',()=>{
  assert.equal(preprocessVersionForMode('center'),'clip-q8-center-v1');
  assert.equal(preprocessVersionForMode(true),'clip-q8-pad-v1');
  assert.equal(preprocessVersionForMode(false),'clip-q8-default-v1');
  assert.equal(CATALOG_REFERENCE_PREPROCESS,'clip-q8-center-v1');
  assert.equal(catalogPreprocessAccepted('clip-q8-center-v1'),true);
  assert.equal(catalogPreprocessAccepted('clip-q8-default-v1'),false);
  assert.equal(catalogPreprocessAccepted(undefined),false);
  const input=read('src/components/CatalogReferenceInput.tsx');
  assert.match(input,/clipEmbeddingWithPreprocess\(photo,undefined,'center'\)/);
  assert.match(input,/name="reference_preprocess"/);
  const page=read('src/app/admin/catalog/page.tsx');
  assert.ok((page.match(/catalogPreprocessAccepted\(form\.get\('reference_preprocess'\)\)/g)??[]).length>=2);
  assert.match(page,/photo_sha256/);
});

test('seed queue is gated, read-only, and documents permission verification',()=>{
  const page=read('src/app/admin/catalog/page.tsx');
  assert.match(page,/smartScanSeedingEnabled\(\)&&<DropWatchSeedQueue\/>/);
  const queue=page.slice(page.indexOf('async function DropWatchSeedQueue'),page.indexOf('export default async function Catalog'));
  assert.doesNotMatch(queue,/\.insert\(|\.update\(|\.delete\(|\.upload\(/);
  assert.match(queue,/catalog display and derived embedding/);
  const sql=read('supabase/release-candidates/soldkicks-smartscan-seed-provenance.sql');
  assert.match(sql,/NOT APPLIED/);
  assert.match(sql,/rights_surfaces @> array\['catalog_display','derived_embedding'\]/);
  assert.match(sql,/revoke all on public\.smartscan_reference_provenance from public, anon, authenticated/);
});
