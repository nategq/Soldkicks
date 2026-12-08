import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const b='00000000-0000-4000-8000-00000000000';
const [round,room,listing,seller,one,two]=Array.from({length:6},(_,i)=>b+(i+1));
const v='soldkicks-direct-auction-card-v1';
test('candidate private consent SQL fences exact invited users, one binding, and live-only evidence',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  await db.exec('create role anon; create role authenticated; create role service_role; create schema soldkicks_auction_direct;');
  await db.exec(`create table soldkicks_auction_direct.host_preparations(
    round_id uuid primary key,room_id uuid,listing_id uuid,seller_id uuid,seller_account text,buyer_a uuid,buyer_b uuid,
    state text,created_at timestamptz,prepare_until timestamptz)`);
  await db.query(`insert into soldkicks_auction_direct.host_preparations values ($1,$2,$3,$4,'acct_exact',$5,$6,'preparing',now(),now()+interval '15 minutes')`,
    [round,room,listing,seller,one,two]);
  await db.exec(readFileSync(new URL('../supabase/release-candidates/soldkicks-live-direct-auction-buyer-setup.sql',import.meta.url),'utf8'));
  const call=async (f,params)=>(await db.query('select public.soldkicks_auction_'+f+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') as result',params)).rows[0].result;
  const reserve=(u,c)=>call('reserve_buyer_setup',[room,round,u,c,v]);
  const r=await reserve(one,'cus_One');
  assert.equal((await reserve(one,'cus_One')).consentId,r.consentId);
  assert.equal(await reserve(seller,'cus_Seller'),null);
  assert.equal(await reserve(one,'cus_Other'),null);
  const r2=await reserve(two,'cus_Two'); assert.notEqual(r.consentId,r2.consentId);
  const bind=(u,c,s)=>call('bind_buyer_setup',[room,round,u,c,s]);
  assert.equal(await bind(one,r.consentId,'cs_test_forbidden'),false);
  assert.equal(await bind(one,r.consentId,'cs_live_first'),true);
  assert.equal(await bind(one,r.consentId,'cs_live_second'),false);
  assert.equal(await call('mark_buyer_setup_ready',[room,round,two,r.consentId,'cs_live_first','seti_One','pm_One']),false);
  assert.equal(await call('mark_buyer_setup_ready',[room,round,one,r.consentId,'cs_live_first','seti_One','pm_One']),true);
  assert.equal((await call('get_buyer_setup',[room,round,one])).state,'ready');
  await db.exec('set role authenticated');
  await assert.rejects(call('get_buyer_setup',[room,round,one]),/permission denied/);
});
