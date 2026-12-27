import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {vector} from '@electric-sql/pglite/vector';

const base=readFileSync(new URL(
  '../supabase/release-candidates/soldkicks-smartscan-catalog-base.sql',import.meta.url),'utf8');
const basis=i=>JSON.stringify(Array.from({length:512},(_,n)=>n===i?1:0));

test('catalog base RC applies idempotently from empty and locks down privileges',async t=>{
  const db=new PGlite({extensions:{vector}});
  t.after(()=>db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema storage;
    create table storage.objects(metadata jsonb);
  `);
  await db.exec(base);
  await db.exec(base); // idempotent re-run
  const q=(sql,params=[])=>db.query(sql,params).then(r=>r.rows);

  const [privileges]=await q(`select
    has_table_privilege('anon','public.sneaker_catalog','SELECT') as anon_read,
    has_table_privilege('authenticated','public.sneaker_catalog','UPDATE') as client_write,
    has_table_privilege('service_role','public.sneaker_catalog','INSERT') as service_write,
    has_function_privilege('anon','public.smartscan_visual_matches(extensions.vector,double precision)','EXECUTE') as anon_match,
    has_function_privilege('service_role','public.smartscan_visual_matches(extensions.vector,double precision)','EXECUTE') as service_match,
    has_function_privilege('authenticated','public.smartscan_capacity()','EXECUTE') as client_capacity,
    has_function_privilege('service_role','public.smartscan_capacity()','EXECUTE') as service_capacity`);
  assert.deepEqual(privileges,{anon_read:false,client_write:false,service_write:true,
    anon_match:false,service_match:true,client_capacity:false,service_capacity:true});

  await q(`insert into public.sneaker_catalog(brand,model,style_code,review_status,image_embedding,embedding_model,preprocess_version,photo_sha256)
    values('Nike','Demo','QA1100-001','approved',$1,'openai/clip-vit-base-patch32','clip-q8-center-v1',$2)`,
    [basis(0),'a'.repeat(64)]);
  await q(`insert into public.sneaker_catalog(brand,model,style_code) values('Nike','Pending Demo','QA1100-002')`);
  const matches=await q('select * from public.smartscan_visual_matches($1,0.89)',[basis(0)]);
  assert.equal(matches.length,1);
  assert.ok(matches[0].similarity>0.999);
  const [capacity]=await q('select public.smartscan_capacity() as x');
  assert.equal(capacity.x.total,2);
  assert.equal(capacity.x.approved,1);
  assert.equal(capacity.x.pending,1);
  await assert.rejects(
    q(`insert into public.sneaker_catalog(brand,model,style_code,preprocess_version) values('Nike','Bad','QA1100-003','made-up')`),
    /preprocess_version_check/);

  // Audit + provenance release candidates apply on top and stay service-only.
  const read=name=>readFileSync(new URL('../supabase/release-candidates/'+name,import.meta.url),'utf8');
  await db.exec(read('soldkicks-smartscan-catalog-audit.sql'));
  await db.exec(read('soldkicks-smartscan-seed-provenance.sql'));
  const [rcPrivileges]=await q(`select
    has_table_privilege('anon','public.smartscan_catalog_audit','SELECT') as anon_audit,
    has_table_privilege('service_role','public.smartscan_catalog_audit','INSERT') as service_audit_insert,
    has_table_privilege('service_role','public.smartscan_catalog_audit','DELETE') as service_audit_delete,
    has_table_privilege('authenticated','public.smartscan_reference_provenance','SELECT') as client_provenance`);
  assert.deepEqual(rcPrivileges,{anon_audit:false,service_audit_insert:true,
    service_audit_delete:false,client_provenance:false});
  const [row]=await q(`select id from public.sneaker_catalog where style_code='QA1100-001'`);
  await assert.rejects(q(`insert into public.smartscan_reference_provenance
    (catalog_id,source_kind,rights_basis,rights_surfaces,photo_sha256,preprocess_version,reviewer_id)
    values($1,'dropwatch_release','DropWatch display only',array['dropwatch_display'],$2,'clip-q8-center-v1',gen_random_uuid())`,
    [row.id,'b'.repeat(64)]),/rights_surfaces/);
});
