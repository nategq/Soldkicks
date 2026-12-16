import {createHash} from 'node:crypto';
import {ordinaryBetaShipTo} from '../src/lib/ordinary-beta-shipping.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const parsed=ordinaryBetaShipTo.parse({name:'Fixture Buyer',address:{line1:'101 Example Way',city:'Detroit',state:' mi ',postal_code:'48201',country:'US'}});
const fingerprint=value=>createHash('sha256').update(JSON.stringify(ordinaryBetaShipTo.parse(value)),'utf8').digest('hex');
const digest=fingerprint(parsed);
const differentDigest=fingerprint({...parsed,address:{...parsed.address,line1:'102 Example Way'}});
assert.equal(fingerprint({...parsed,name:' Fixture Buyer ',address:{...parsed.address,state:'mi',line2:null}}),digest);
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const s='soldkicks_buy_now_live_beta';
const base=readFileSync('tests/ordinary-buy-now-live-beta.test.mjs','utf8');
const fixtureSchema=base.split("await db.exec(`")[1].split("`);")[0];
const read=p=>readFileSync('supabase/'+p,'utf8');
const pilotSql=read('release-candidates/soldkicks-ordinary-buy-now-single-order-pilot.sql');

test('single exact order: closed default, named pair and amount, rollback, same-order replay, no rearm after void, stop',async()=>{
 const db=new PGlite();
 try{
  await db.exec(fixtureSchema);
  await db.exec(read('migrations/20261212150000_ordinary_buy_now.sql'));
  await db.exec(read('release-candidates/soldkicks-ordinary-buy-now-live-beta.sql'));
  await db.exec(pilotSql);
  for(const n of [1,8,9])await db.query('insert into public.marketplace_profiles values($1)',[id(n)]);
  await db.query("insert into public.ordinary_buy_now_sellers(user_id,stripe_account_id,terms_version,livemode,ready) values($1,'acct_fixture1','fixture',true,true)",[id(1)]);
  await db.exec('grant select,insert,update on public.sneaker_listings to service_role; grant select on public.marketplace_profiles to service_role; set role service_role');
  await db.query('insert into public.sneaker_listings(id,seller_id,price_cents,ordinary_buy_now) values($1,$3,10000,true),($2,$3,10000,true)',[id(11),id(12),id(1)]);
  await db.exec('reset role');
  await db.exec('update '+s+'.controls set intake_open=true');
  await db.query('insert into '+s+'.invites values ($1,$2,true)',[id(1),'acct_fixture1']);
  const reserve=(listing=11,buyer=8,shipHash=digest)=>db.query('select id from public.reserve_ordinary_buy_now_live_beta($1,$2,$3)',[id(listing),id(buyer),shipHash]);
  const authorize=(order,buyer=8)=>db.query('select public.ordinary_buy_now_live_beta_authorized($1,$2) as ok',[order,id(buyer)]);
  const count=async()=>Number((await db.query('select count(*) from public.ordinary_buy_now_orders where livemode')).rows[0].count);
  await assert.rejects(reserve(),/unavailable/);
  await db.query('update '+s+'.single_order_pilot set enabled=true,buyer_id=$1,seller_id=$2,listing_id=$3,destination=$4,total_cents=9000,ship_to_sha256=$5',[id(8),id(1),id(11),'acct_fixture1',digest]);
  await assert.rejects(reserve(11,9),/unavailable/);
  await assert.rejects(reserve(12,8),/unavailable/);
  await assert.rejects(reserve(),/unavailable/);
  assert.equal(await count(),0,'wrong pinned price must roll back order');
  assert.equal((await db.query('select claimed_order_id from '+s+'.single_order_pilot')).rows[0].claimed_order_id,null);
  await db.exec('update '+s+'.single_order_pilot set total_cents=10000');
  await assert.rejects(reserve(11,8,differentDigest),/unavailable/);
  await assert.rejects(reserve(11,8,null),/unavailable/);
  assert.equal(await count(),0,'wrong or absent destination must not reserve');
  assert.equal((await db.query('select claimed_order_id from '+s+'.single_order_pilot')).rows[0].claimed_order_id,null);
  await db.exec('set role service_role');
  let order;
  try{
   await assert.rejects(db.query('select * from '+s+'.single_order_pilot'),/permission denied/);
   await assert.rejects(db.query('select * from public.reserve_ordinary_buy_now($1,$2,true)',[id(11),id(8)]),/unavailable/);
   await assert.rejects(db.query('select * from public.reserve_ordinary_buy_now_live_beta($1,$2)',[id(11),id(8)]),/permission denied/);
   const [a,b]=await Promise.all([reserve(),reserve()]);
   order=a.rows[0].id;
   assert.equal(b.rows[0].id,order);
   assert.equal((await authorize(order)).rows[0].ok,true);
   await assert.rejects(reserve(11,8,differentDigest),/unavailable/);
   assert.equal((await authorize(order,9)).rows[0].ok,false);
  }finally{await db.exec('reset role');}
  await db.exec('update '+s+'.single_order_pilot set enabled=false');
  assert.equal((await authorize(order)).rows[0].ok,false);
  await db.exec('update '+s+'.single_order_pilot set enabled=true');
  await db.query("update public.ordinary_buy_now_orders set state='void' where id=$1",[order]);
  await assert.rejects(reserve(),/unavailable/);
  assert.equal((await db.query('select claimed_order_id from '+s+'.single_order_pilot')).rows[0].claimed_order_id,order);
  assert.equal(await count(),1);
 }finally{await db.close();}
});
