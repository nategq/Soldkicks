import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('indexed exact lookup returns approved identities, preserves release links and signals conflicts', async () => {
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.sneaker_catalog (
        id uuid primary key, brand text, model text, colorway text, style_code text,
        retail_price_cents integer, description text, reference_photo_path text, review_status text
      );
      create table public.sneaker_catalog_barcode (barcode text primary key, catalog_id uuid);
      create table public.releases (id uuid primary key, published boolean, style_key text, brand_key text);
      insert into public.sneaker_catalog values
        ('00000000-0000-4000-8000-000000000001','Nike','Fixture One',null,'DUMMY-001',null,null,null,'approved'),
        ('00000000-0000-4000-8000-000000000002','Nike','Fixture Two',null,'DUMMY-002',null,null,null,'approved'),
        ('00000000-0000-4000-8000-000000000003','Nike','Fixture Three',null,'DUMMY-003',null,null,null,'pending');
      insert into public.sneaker_catalog_barcode values
        ('0000000000001','00000000-0000-4000-8000-000000000001'),
        ('0000000000003','00000000-0000-4000-8000-000000000003');
      insert into public.releases values
        ('00000000-0000-4000-8000-000000000004',true,'DUMMY-001','nike'),
        ('00000000-0000-4000-8000-000000000005',false,'DUMMY-002','nike');
      grant select on public.sneaker_catalog,public.sneaker_catalog_barcode,public.releases to service_role;
    `);
    const sql=await readFile(new URL('../supabase/migrations/20261209203000_smartscan_exact_codes.sql',import.meta.url),'utf8');
    await db.exec(sql);
    const readMigration=name=>readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
    const budget=await readMigration('20261204203000_public_smartscan.sql');
    await db.exec(budget.slice(budget.indexOf('create table public.public_smartscan_rate('),budget.indexOf('create table public.public_smartscan_feedback_queue(')));
    await db.exec(budget.slice(budget.indexOf('create function public.public_smartscan_admit('),budget.indexOf('create function public.public_smartscan_feedback(')));
    await db.exec(await readMigration('20261209210000_smartscan_atomic_exact_lookup.sql'));
    await db.exec('set role service_role');
    const find=async (barcode,styles)=>(await db.query('select style_code, release_id from public.smartscan_exact_codes($1,$2)',[barcode,styles])).rows;
    assert.deepEqual(await find('0000000000001',['DUMMY-001']),[{style_code:'DUMMY-001',release_id:'00000000-0000-4000-8000-000000000004'}]);
    assert.deepEqual(await find('missing',['DUMMY-002']),[{style_code:'DUMMY-002',release_id:null}]);
    assert.deepEqual(await find('0000000000003',['DUMMY-003']),[]);
    assert.equal((await find('0000000000001',['DUMMY-002'])).length,2);
    const admit=async key=>(await db.query(
      'select public.smartscan_admitted_exact_codes($1,$2,$3) as result',[key,'0000000000001',['DUMMY-001']]
    )).rows[0].result;
    assert.deepEqual(await admit('invalid'),{admitted:false});
    const key='a'.repeat(43);
    // Keep the original quota and do not return any rows when it is exceeded.
    for(let i=0;i<24;i++){
      const result=await admit(key);
      assert.equal(result.admitted,true);
      assert.equal(result.rows[0].style_code,'DUMMY-001');
    }
    assert.deepEqual(await admit(key),{admitted:false});
    for(const role of ['anon','authenticated']){
      await db.exec('reset role; set role '+role);
      await assert.rejects(find('0000000000001',[]),/permission denied/);
      await assert.rejects(admit(key),/permission denied/);
    }
  }finally{await db.close()}
});
