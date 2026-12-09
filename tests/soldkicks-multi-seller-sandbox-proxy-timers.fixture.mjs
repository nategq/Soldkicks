// Disposable local DB + synthetic provider proof. No hosted Stripe calls.
import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {composeMultiSellerAuctionSandbox} from '../scripts/soldkicks-compose-multi-seller-auction-sandbox.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [sellerA,sellerB,buyerA,buyerB]=[1,2,3,4].map(id);
const accA='acct_IsolatedSellerA1',accB='acct_IsolatedSellerB2';
const platform='acct_1UhOA1LgC2aFSiLC',origin='https://isolated-fixture.vercel.app';
const schema='soldkicks_auction_multi_test',prefix='soldkicks_auction_multi_test_';
const compose=composeMultiSellerAuctionSandbox();
const parity=readFileSync(new URL('../supabase/release-candidates/auction-multi-seller-sandbox/104-proxy-timers.sql',import.meta.url),'utf8');

test('Sandbox proxy modes preserve eligibility, clearing price, deadline and seller routing',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec("create role anon;create role authenticated;create role service_role;create table public.orders(sentinel text);insert into public.orders values('untouched');");
 await assert.rejects(db.exec(compose),/Not an approved/);
 await db.exec('rollback');
 await db.exec("set soldkicks.multi_seller_sandbox_install_scope='uorfkmptxsgwdkezacyc:stripe-test:multi-seller-auctions-v1';"+
  "set soldkicks.multi_seller_sandbox_origin='"+origin+"';create schema soldkicks_auction_direct;");
 await assert.rejects(db.exec(compose),/Not an approved/);
 await db.exec('rollback; drop schema soldkicks_auction_direct; create schema soldkicks_auction_preview');
 await db.exec(compose);
 const rpc=async(n,...args)=>(await db.query('select public.'+prefix+n+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 const attest=(p=platform,o=origin)=>rpc('assert_scope',p,o);
 assert.equal(await attest(),null);
 for(const actor of [sellerA,sellerB,buyerA,buyerB])await db.query('insert into '+schema+'.marketplace_profiles(id) values($1)',[actor]);
 const register=(seller,account)=>db.query('insert into '+schema+".soldkicks_live_direct_seller_pilot(profile_id,consent_version,stripe_account_id) values($1,'soldkicks-live-direct-onboarding-v1',$2)",[seller,account]);
 await assert.rejects(register(sellerA,'acct_1Uk6uMQ6vSdwFPCm'),/violates check constraint/);
 await assert.rejects(register(sellerA,'acct_1UhZiHLXC9a8QD9m'),/violates check constraint/);
 await assert.rejects(register(sellerA,'acct_1Ujk8ALgC2nAxcaz'),/violates check constraint/);
 await register(sellerA,accA);assert.equal(await attest(),null);
 await register(sellerB,accB);
 assert.deepEqual(await attest(),{state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'});
 assert.equal(await attest('acct_LivePlatformA'),null);
 assert.equal(await attest(platform,'https://other.vercel.app'),null);
 await db.exec('set role authenticated');await assert.rejects(attest(),/permission denied/);
 await assert.rejects(rpc('write_verified_bid',id(9),buyerA,id(99),1000),/permission denied/);
 await db.exec('reset role; set role service_role');
 await assert.rejects(db.query('select * from '+schema+'.claims'),/permission denied/);
 assert.deepEqual(await rpc('write_verified_bid',id(9),buyerA,id(99),1000),{outcome:'unavailable'});
 await db.exec('reset role');
 await db.exec(parity);
 for (const [n,host,account,timer,seconds,increment] of [
  [1,sellerA,accA,'anti_snipe',10,100],[2,sellerB,accB,'sudden_death',15,200]
 ]){
  const room=id(n*10),listing=id(n*10+1);
  await db.query('insert into '+schema+".live_streams(id,seller_id,status) values($1,$2,'preparing')",[room,host]);
  await db.query('insert into '+schema+".sneaker_listings(id,seller_id,listing_type,status,photo_urls,price_cents,brand,model_name,us_size,size_system) values($1,$2,'live_auction','queued',array['shoe.webp'],500,'Fixture','Sneaker',10,'US')",[listing,host]);
  assert.equal((await rpc('pilot_host','open_broadcast',host,account,room,null,null,null,buyerA,buyerB)).state,'live');
  const {roundId:round}=await rpc('browser_draft_enhanced',platform,origin,room,host,'prepare',null,listing,2000,timer,seconds,increment);
  const view=buyer=>rpc('browser_actor',platform,origin,room,buyer);
  assert.equal((await view(buyerA)).enhancedBidding,true);
  assert.equal((await view(buyerA)).durationSeconds,seconds);
  assert.equal((await view(buyerB)).timerMode,timer);
  assert.equal(await rpc('browser_draft_enhanced',platform,origin,room,host,'prepare',null,listing,2000,timer,60,increment),null);
  assert.equal((await rpc('browser_draft_enhanced',platform,origin,room,host,'start',round,null,null,null,null,null)).state,'awaiting_buyers');
  for (const [i,buyer] of [buyerA,buyerB].entries()){
   const suffix='Fixture'+n+i,customer='cus_'+suffix,session='cs_test_'+suffix,method='pm_'+suffix;
   const {consentId}=await rpc('reserve_buyer_setup',room,round,buyer,customer,'soldkicks-direct-auction-card-v1');
   assert.equal(await rpc('bind_buyer_setup',room,round,buyer,consentId,session),true);
   assert.equal(await rpc('mark_buyer_setup_ready',room,round,buyer,consentId,session,'seti_'+suffix,method),true);
   assert.equal(await rpc('save_actor_shipping',room,round,buyer,host,account,
     {name:'Synthetic Buyer',address:{line1:'1 Fixture Lane',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}}),true);
  }
  assert.equal((await rpc('browser_draft_enhanced',platform,origin,room,host,'start',round,null,null,null,null,null)).state,'open');
  const first=await view(buyerA);
  assert.equal(Date.parse(first.endsAt)-Date.parse(first.startsAt),seconds*1000);
  assert.equal((await rpc('write_verified_max_bid',round,buyerA,id(n*100),2500)).outcome,'accepted');
  let projection=await view(buyerA);
  assert.equal(projection.currentCents,2000);
  assert.equal(projection.yourMaxCents,2500);
  assert.equal((await view(buyerB)).yourMaxCents,null);
  // Set the clock into the last three seconds using real wait; no fencing changes for bid/extension.
  if(n===1) await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(first.endsAt)-Date.now()-2200)));
  const manual=()=>rpc('write_verified_bid',round,buyerB,id(n*100+1),2000+increment);
  assert.equal((await manual()).outcome,'accepted');
  const end=(await view(buyerA)).endsAt;
  assert.equal(Date.parse(end)-Date.parse(first.endsAt),n===1?5000:0);
  assert.equal((await manual()).outcome,'accepted');
  assert.equal((await view(buyerB)).endsAt,end);
  assert.equal((await rpc('write_verified_max_bid',round,buyerA,id(n*100+2),2600)).outcome,'accepted');
  projection=await view(buyerA);
  assert.equal(projection.currentCents,2000+2*increment);
  assert.equal(projection.yourMaxCents,2600);
  assert.equal(projection.endsAt,end);
  assert.equal(projection.leading,true);
  assert.equal((await view(host)).yourMaxCents,null);
  assert.equal((await rpc('acquire_mapped_round',room,round)).outcome,'not_due');
  if(n===1){
   await new Promise(resolve=>setTimeout(resolve, Math.max(0,Date.parse(end)-Date.now()+50)));
   const claim=await rpc('acquire_mapped_round',room,round);
   assert.equal(claim.outcome,'claimed');
   const exact=await rpc('read_exact_claim',round,claim.claimKey);
   assert.equal(exact.buyerId,buyerA);assert.equal(exact.sellerAccount,account);
   assert.equal(exact.amountCents,2200);assert.equal(exact.feeCents,154);
  }
 }
 await db.exec('set role authenticated');
 await assert.rejects(rpc('write_verified_max_bid',id(1000),buyerA,id(1001),2000),/permission denied/);
 await db.exec('reset role;set role service_role');
 await assert.rejects(db.query('select * from '+schema+'.proxy_offers'),/permission denied/);
 await db.exec('reset role');
 assert.deepEqual((await db.query('select * from public.orders')).rows,[{sentinel:'untouched'}]);
});
