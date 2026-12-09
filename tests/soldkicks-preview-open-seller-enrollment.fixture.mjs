import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const sql=await readFile(new URL('../supabase/release-candidates/soldkicks-preview-open-seller-enrollment.sql',import.meta.url),'utf8');
const [a,b,previous,unverified,outside]=[1,2,3,4,5].map(n=>`${n}0000000-0000-4000-8000-000000000000`);
const marker='uorfkmptxsgwdkezacyc:stripe-test:open-seller-enrollment-v1';
const consent='soldkicks_live_direct_marketplace_v1';
const prefix='soldkicks_auction_preview_';
async function fixture(){
  const db=new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean not null default false);
    create table public.marketplace_profiles(id uuid primary key,stripe_account_id text,stripe_preview_account_id text,restricted boolean not null default false);
    create table public.sneaker_listings(seller_id uuid,is_official bool);
    create function public.marketplace_account_is_banned(uuid) returns bool language sql
      as 'select coalesce((select restricted from public.marketplace_profiles where id=$1),true)';
    create function public.marketplace_user_trade_restricted(uuid) returns bool language sql
      as 'select public.marketplace_account_is_banned($1)';
  `);
  for(const id of [a,b,previous,unverified,outside]){
    await db.query('insert into auth.users values($1,null,$2,false)',[id,id===unverified?null:'2026-01-01']);
    await db.query('insert into public.marketplace_profiles values($1,null,$2,false)',[id,id===previous?'acct_OlderPreview':null]);
  }
  return {db,call:async(name,args)=>{
    const placeholders=args.map((_,i)=>'$'+(i+1)).join(',');
    const {rows}=await db.query('select public.'+prefix+name+'('+placeholders+') as result',args);
    return rows[0].result;
  }};
}
async function approved(db){
  await db.query('select set_config(\'soldkicks.open_seller_preview_install_scope\',$1,false)',[marker]);
  await db.exec(sql);
}
test('install requires an explicit Sandbox marker and refuses canonical production-style databases',async()=>{
  const {db}=await fixture();
  try{
    await assert.rejects(db.exec(sql),/Not an isolated/);
    await db.exec('rollback');
    await db.exec('create schema soldkicks_auction_direct');
    await assert.rejects(approved(db),/Not an isolated/);
    await db.exec('rollback');
  }finally{await db.close();}
});
test('candidate is closed by default; approved Sandbox actors get distinct immutable accounts without overwriting older bindings',async()=>{
  const {db,call}=await fixture();
  try{
    await approved(db);
    const read=id=>call('read_multi_seller_enrollment',[id]);
    const reserve=(id,c=consent)=>call('reserve_multi_seller',[id,c]);
    const bind=(id,k,c)=>call('bind_multi_seller',[id,k,c]);
    assert.equal(await reserve(a),null);
    const denied=await db.query(`select has_function_privilege('authenticated','public.${prefix}reserve_multi_seller(uuid,text)','execute') as auth,
       has_table_privilege('service_role','soldkicks_preview_open_seller.enrollments','INSERT') as direct`);
    assert.deepEqual(denied.rows[0],{auth:false,direct:false});
    await db.query('insert into soldkicks_preview_open_seller.roster(profile_id,enabled) values ($1,true)',[a]);
    assert.deepEqual(await read(a),{sellerId:a,state:'reservation_review'});
    assert.deepEqual(await reserve(a),{sellerId:a,state:'reservation_review'});
    await db.query('update soldkicks_preview_open_seller.roster set creation_approved=true,provider_inventory_checked_at=clock_timestamp() where profile_id=$1',[a]);
    for(const id of [b,previous,unverified])
      await db.query('insert into soldkicks_preview_open_seller.roster values($1,true,true,clock_timestamp())',[id]);
    assert.equal(await reserve(unverified),null);
    assert.equal(await reserve(outside),null);
    assert.equal(await reserve(a,'wrong-consent'),null);
    assert.equal((await reserve(previous)).state,'existing_connection_review');
    assert.equal((await read(previous)).accountId,undefined);
    const ba=await reserve(a),bb=await reserve(b);
    assert.equal(ba.state,'reserved');assert.equal(bb.state,'reserved');
    assert.notEqual(ba.requestKey,bb.requestKey);
    assert.equal((await reserve(a)).requestKey,ba.requestKey);
    assert.equal(await bind(b,ba.requestKey,'acct_SandboxNewA'),false);
    assert.equal(await bind(a,ba.requestKey,'acct_1UhOA1LgC2aFSiLC'),false);
    assert.equal(await bind(a,ba.requestKey,'acct_1UhZiHLXC9a8QD9m'),false);
    assert.equal(await bind(a,ba.requestKey,'acct_SandboxNewA'),true);
    assert.equal(await bind(a,ba.requestKey,'acct_SandboxNewA'),true);
    assert.equal(await bind(a,ba.requestKey,'acct_Replacement'),false);
    assert.equal(await bind(b,bb.requestKey,'acct_SandboxNewA'),false);
    await db.query("update soldkicks_preview_open_seller.enrollments set reserved_at=clock_timestamp()-interval '31 minutes' where seller_id=$1",[b]);
    assert.equal(await bind(b,bb.requestKey,'acct_SandboxNewB'),false);
    assert.equal((await reserve(b)).state,'reservation_review');
    assert.equal((await read(a)).accountId,'acct_SandboxNewA');
    assert.equal((await db.query('select stripe_preview_account_id from public.marketplace_profiles where id=$1',[previous])).rows[0].stripe_preview_account_id,'acct_OlderPreview');
  }finally{await db.close();}
});

test('exact existing Sandbox fixture can be read without adopting it; conflicts fail closed',async()=>{
  const {db,call}=await fixture();
  const actor='19ea7346-52ca-45c4-a575-f898fd04ed5d';
  const account='acct_1Ujk8ALgC2nAxcaz';
  const read=()=>call('read_multi_seller_enrollment',[actor]);
  try{
    await approved(db);
    await db.query('insert into auth.users values($1,$2,clock_timestamp(),false)',[actor,'nategq+soldkicks-preview-host@gmail.com']);
    await db.query('insert into public.marketplace_profiles values($1,null,$2,false)',[actor,account]);
    assert.equal(await read(),null);
    await db.query('insert into soldkicks_preview_open_seller.roster(profile_id,enabled) values($1,true)',[actor]);
    assert.deepEqual(await read(),{sellerId:actor,state:'existing_test_binding',accountId:account});
    assert.equal((await call('reserve_multi_seller',[actor,consent])).state,'existing_connection_review');
    assert.equal(await call('bind_multi_seller',[actor,a,account]),false);
    await db.query('update public.marketplace_profiles set stripe_preview_account_id=$1 where id=$2',[account,b]);
    assert.equal((await read()).state,'existing_connection_review');
    await db.query('update public.marketplace_profiles set stripe_preview_account_id=null where id=$1',[b]);
    await db.query('update auth.users set email=$1 where id=$2',['changed@example.test',actor]);
    assert.equal((await read()).state,'existing_connection_review');
    assert.equal((await db.query('select count(*) as total from soldkicks_preview_open_seller.enrollments')).rows[0].total,0);
  }finally{await db.close();}
});
