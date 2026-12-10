import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {vector} from '@electric-sql/pglite/vector';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const migration=read('supabase/migrations/20261210170000_smartscan_crowd_catalog.sql');
const basis=i=>JSON.stringify(Array.from({length:512},(_,n)=>n===i?1:0));
const near=JSON.stringify(Array.from({length:512},(_,n)=>n===0?.96:n===1?.28:0));
const actor=i=>'01000000-0000-4000-8000-'+i.toString(16).padStart(12,'0');

test('private crowd RPCs preserve distinct tally, consensus indexing and admin authority',async t=>{
 const db=new PGlite({extensions:{vector}});
 t.after(()=>db.close());
 await db.exec(`
   create role anon; create role authenticated; create role service_role;
   create schema extensions; create extension vector schema extensions;
   create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,is_anonymous boolean,banned_until timestamptz);
 `);
 await db.exec(read('supabase/smartscan-catalog.sql'));
 await db.exec(`alter table public.sneaker_catalog add column review_status text not null default 'pending',
   add column reference_photo_path text, add column image_embedding extensions.vector(512), add column embedding_model text;`);
 await db.exec(migration);

 const q=(sql,params=[])=>db.query(sql,params).then(r=>r.rows);
 const vote=async ({i=null,session=null,brand='Nike',model='Demo Court 1',color='Black White',sku='QA1100-001',embedding=basis(0)}={})=>
   (await q('select public.smartscan_crowd_vote($1,$2,$3,$4,$5,$6,$7) as x',[brand,model,color,sku,embedding,i===null?null:actor(i),session]))[0].x;
 const lock=async ({submission=null,brand=null,model=null,color=null,sku=null,embedding=null}={})=>
   (await q('select public.smartscan_crowd_admin_lock($1,$2,$3,$4,$5,$6,$7) as x',[actor(1),submission,brand,model,color,sku,embedding]))[0].x;
 const pending=async (sku=null,embedding=null)=>q('select * from public.smartscan_match_pending_crowd($1,$2)',[sku,embedding]);
 const counts=async sku=>(await q('select count(*)::integer as n from public.sneaker_catalog where style_code=$1',[sku]))[0].n;
 for(let i=1;i<=60;i++)await q('insert into auth.users values($1,now(),false,null)',[actor(i)]);

 await t.test('neither client role can inspect actor IDs or invoke privileged RPCs',async()=>{
   const [permissions]=await q(`select
     has_table_privilege('anon','public.sneaker_catalog_submissions','SELECT') as guest_read,
     has_table_privilege('authenticated','public.sneaker_catalog_submissions','INSERT') as client_write,
     has_function_privilege('authenticated','public.smartscan_crowd_admin_lock(uuid,uuid,text,text,text,text,extensions.vector)','EXECUTE') as client_lock,
     has_function_privilege('service_role','public.smartscan_crowd_admin_lock(uuid,uuid,text,text,text,text,extensions.vector)','EXECUTE') as service_lock`);
   assert.deepEqual(permissions,{guest_read:false,client_write:false,client_lock:false,service_lock:true});
   assert.equal((await vote({i:998})).state,'invalid');
   assert.equal((await vote({i:1,session:'e'.repeat(64)})).state,'invalid');
   assert.equal((await vote({i:1,brand:'???'})).state,'invalid');
   assert.equal((await vote({i:1,embedding:'[1]'})).state,'invalid');
   assert.equal((await lock({brand:'Nike',model:'?',color:'White',sku:'VALID1',embedding:basis(0)})).state,'invalid');
 });
 await t.test('session dedupe, verified account dedupe and disagreement isolation',async()=>{
   const guest=await vote({session:'a'.repeat(64)});
   assert.equal(guest.approvals,0);
   assert.equal((await vote({session:'a'.repeat(64)})).submissionId,guest.submissionId);
   const first=await vote({i:1});
   const redo=await vote({i:1,brand:' NIKE ',model:'Demo-Court 1',sku:'qa1100-001',color:'BLACK/WHITE'});
   assert.equal(redo.state,'already_voted');
   assert.equal(redo.submissionId,first.submissionId);
   assert.equal(redo.approvals,1);
   assert.equal((await pending('qa1100-001'))[0].approvals,1);
   assert.equal((await vote({i:60,model:'Different identity'})).approvals,1);
   assert.equal((await pending('QA1100-001')).length,0);
   assert.equal((await pending(null,basis(0))).length,0);
 });
 await t.test('49 approvals do not publish; the 50th creates one normalized mean not a personal frame',async()=>{
   for(let i=2;i<=49;i++) {
      const next=await vote({i,embedding:near});
      assert.equal(next.approvals,i);
      assert.equal(next.state,'pending');
   }
   assert.equal(await counts('QA1100-001'),0);
   const fiftieth=await vote({i:50,embedding:near});
   assert.equal(fiftieth.state,'promoted');
   assert.equal(fiftieth.approvals,50);
   assert.equal(await counts('QA1100-001'),1);
   const [row]=await q(`select verified_by_admin,image_embedding::text as embedding,
     extensions.vector_norm(image_embedding) as norm
     from public.sneaker_catalog where id=$1`,[fiftieth.catalogId]);
   assert.equal(row.verified_by_admin,false);
   assert.ok(Math.abs(row.norm-1)<1e-6);
   assert.notEqual(row.embedding,basis(0));
   assert.notEqual(row.embedding,near);
   assert.equal((await pending('QA1100-001')).length,0);
   assert.equal((await vote({i:50,embedding:near})).state,'verified');
 });
 await t.test('text consensus can publish without indexing a visually disputed shoe',async()=>{
   let result;
   for(let i=1;i<=50;i++)result=await vote({i,sku:'QA2200-001',embedding:basis(i%2)});
   assert.equal(result.state,'promoted');
   assert.deepEqual(await q("select image_embedding is null as empty from public.sneaker_catalog where style_code='QA2200-001'"),[{empty:true}]);
 });
 await t.test('admin lock supersedes conflicting votes but preserves curated reference and identity',async()=>{
   const disputed=await vote({i:1,sku:'QA3300-001',model:'Alternate 2'});
   const verified=await vote({i:2,sku:'QA3300-001'});
   const locked=await lock({submission:verified.submissionId});
   assert.equal(locked.state,'locked');
   const [entry]=await q('select verified_by_admin,image_embedding is null as empty from public.sneaker_catalog where id=$1',[locked.catalogId]);
   assert.deepEqual(entry,{verified_by_admin:true,empty:true});
   assert.equal((await q('select state from public.sneaker_catalog_submissions where id=$1',[disputed.submissionId]))[0].state,'superseded');
   assert.equal((await vote({i:3,sku:'QA3300-001',model:'Hijack model'})).state,'locked');
   const exact=await lock({brand:'Nike',model:'Demo Court 1',color:'Black White',sku:'QA3300-001',embedding:basis(0)});
   assert.equal(exact.catalogId,locked.catalogId);
   assert.equal((await q('select image_embedding is null as empty from public.sneaker_catalog where id=$1',[locked.catalogId]))[0].empty,false);
   await q("update public.sneaker_catalog set reference_photo_path='catalog/curated.jpg' where id=$1",[locked.catalogId]);
   assert.equal((await lock({brand:'Nike',model:'Hijack model',color:'Black White',sku:'QA3300-001',embedding:basis(1)})).state,'conflict');
   assert.deepEqual(await q('select model,reference_photo_path from public.sneaker_catalog where id=$1',[locked.catalogId]),[{model:'Demo Court 1',reference_photo_path:'catalog/curated.jpg'}]);
 });
 await t.test('owner can correct a crowd-promoted identity without creating a duplicate',async()=>{
   const locked=await lock({brand:'Nike',model:'Corrected Court 1',color:'Black White',sku:'QA1100-001',embedding:basis(7)});
   assert.equal(locked.state,'locked');
   assert.equal(await counts('QA1100-001'),1);
   const [row]=await q('select model,verified_by_admin,image_embedding::text as image from public.sneaker_catalog where id=$1',[locked.catalogId]);
   assert.deepEqual(row,{model:'Corrected Court 1',verified_by_admin:true,image:basis(7)});
   assert.equal((await q("select count(*)::int as n from public.sneaker_catalog_submissions where sku='QA1100-001' and state='superseded'"))[0].n,52);
 });
 await t.test('no SKU creates stable synthetic key and may be upgraded in place by the owner',async()=>{
   const n=await vote({i:1,sku:null,model:'Demo Court 2',embedding:basis(5)});
   assert.equal((await pending(null,basis(5)))[0].submission_id,n.submissionId);
   assert.equal((await q('select count(*)::integer as n from public.smartscan_pending_crowd_queue(999)'))[0].n,1);
   const locked=await lock({submission:n.submissionId});
   assert.equal(locked.state,'locked');
   const [entry]=await q('select style_code from public.sneaker_catalog where id=$1',[locked.catalogId]);
   assert.match(entry.style_code,/^SKG-[0-9a-f]{32}$/);
   const exact=await lock({brand:'Nike',model:'Demo Court 2',color:'Black White',sku:'QA4400-001',embedding:basis(4)});
   assert.equal(exact.state,'locked');
   assert.equal(exact.catalogId,locked.catalogId);
   assert.equal(await counts('QA4400-001'),1);
 });
});
