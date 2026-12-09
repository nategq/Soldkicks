import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const sql=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const candidate=n=>sql('../supabase/release-candidates/soldkicks-'+n+'.sql');
const db=new PGlite(),platform='acct_1UhWcfL3kS8Xmdg8';
try{
 await db.exec(sql('./fixtures/soldkicks-auction-production/baseline.sql'));
 await db.exec(sql('./fixtures/soldkicks-auction-production/production-triggers.sql'));
 await db.exec('create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean default false);');
 await db.exec("insert into public.marketplace_profiles(id,username) values('00000000-0000-4000-8000-000000000001','fixture-pilot'); insert into public.soldkicks_live_direct_seller_pilot(profile_id,consent_version,consent_at,stripe_account_id) values('00000000-0000-4000-8000-000000000001','soldkicks-live-direct-onboarding-v1',now(),'acct_1Uk6uMQ6vSdwFPCm');");
 await db.exec("set soldkicks.auction_claims_install_scope='aloahvgxogdhyflipppr:canonical-claims-only-v1';");
 for(const name of ['claims-bootstrap','due-round','writer','pipeline','durable-settlement','order-handoff','stock-gate','legacy-fence','pilot-host'])
   await db.exec(candidate('live-direct-auction-'+name));
 for(const name of ['auction-enrollment','admission-v1','live-auction-writers','live-terminal','live-winner-auth','live-browser','live-entry-holds','live-stock-release','order-evidence','live-scheduler'])
   await db.exec(candidate('multi-seller-'+name));
 const mig=candidate('multi-seller-runtime-attestation');
 await assert.rejects(db.exec(mig),/Run only on the closed/);
 await db.exec("rollback; set soldkicks.multi_seller_runtime_install_scope='aloahvgxogdhyflipppr:multi-seller-attestation-v1';");
 await db.exec(mig);
 await db.exec(candidate('multi-seller-launch-status'));

 await db.exec(candidate('multi-seller-live-setup-only-bids'));
 const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const [sellerA,sellerB,legacySeller,buyerA,buyerB,unverified]=[2,3,4,5,6,7].map(id);
 for(const [n,actor] of [sellerA,sellerB,legacySeller,buyerA,buyerB,unverified].entries()){
   await db.query('insert into public.marketplace_profiles(id,username) values($1,$2)',[actor,'batch-one-actor-'+n]);
   await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,case when $3 then now() end)',[actor,'batch-one-actor-'+n+'@example.test',actor!==unverified]);
 }
 await db.exec("update soldkicks_auction_direct.multi_live_runtime_evidence set deployment_sha=repeat('a',40),settlement_verified_at=now(),scheduler_credentials_checked_at=now(),scheduler_verified_at=now(),browser_verified_at=now(); update soldkicks_auction_direct.multi_seller_mode set onboarding_open=true,round_mapping_open=true; update soldkicks_auction_direct.multi_seller_admission_control_v1 set preparation_open=true; update soldkicks_auction_direct.multi_live_writer_control set intake_open=true;");
 const rpc=async(n,...args)=>(await db.query('select public.soldkicks_auction_'+n+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') v',args)).rows[0].v;
 const w=(n,...args)=>rpc('multi_live_'+n,...args);
 const makeRoom=async(seller,n)=>{
   const room=id(n),listing=id(n+1),acct='acct_ProxyTimerFixture'+n;
   const reservation=await rpc('reserve_multi_seller',seller,'soldkicks_live_direct_marketplace_v1');
   assert.equal(await rpc('bind_multi_seller',seller,reservation.requestKey,acct),true);
   assert.equal(await rpc('record_multi_seller_eligibility',seller,acct,true),true);
   await db.query("insert into public.live_streams(id,seller_id,status,title) values($1,$2,'live','Phase 2 Fixture')",[room,seller]);
   await db.query("insert into public.sneaker_listings(id,seller_id,listing_type,status,photo_urls,price_cents,brand,model_name,us_size,size_system) values($1,$2,'live_auction','queued',array['shoe.webp'],2000,'Fixture','Pair',10,'US')",[listing,seller]);
   return {seller,room,listing,acct,n};
 };
 const ship={name:'Synthetic Buyer',address:{line1:'1 Fixture Lane',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
 const publish=async({seller,room,acct,n},round)=>{
   for(const [i,b] of [buyerA,buyerB].entries()){
    assert.equal(await w('record_ready',room,round,b,id(n+2+i),acct,'cus_Fixture'+n+i,'seti_Fixture'+n+i,'pm_Fixture'+n+i,ship),true);
   }
   assert.equal(await w('publish',seller,room,round),true);
 };
 const legacy=await makeRoom(legacySeller,10);
 const old=await w('browser_prepare',legacy.room,legacy.seller,legacy.listing,2000);
 await publish(legacy,old.roundId);
 assert.equal(await w('write_bid',old.roundId,buyerA,id(101),2000),true);
 await db.exec(candidate('multi-seller-live-proxy-timers'));
 const getRound=async round=>(await db.query('select state,timer_mode,duration_seconds,extension_count,extract(epoch from closes_at-opened_at)::int as duration,closes_at from soldkicks_auction_direct.multi_live_rounds where round_id=$1',[round])).rows[0];
 const assertTimer=async(round,mode,seconds,extensions)=>{
   const got=await getRound(round);
   assert.equal(got.timer_mode,mode);assert.equal(got.duration_seconds,seconds);
   assert.equal(got.extension_count,extensions);assert.equal(got.duration,seconds+5*extensions);
   return got;
 };
 await assertTimer(old.roundId,'legacy',300,0);
 assert.equal(await w('write_bid',old.roundId,buyerA,id(101),2000),true);
 assert.equal(await w('write_bid_v2',old.roundId,buyerB,id(102),2400,true),false);
 assert.equal(await w('write_bid',old.roundId,buyerB,id(102),2100),true);

 const anti=await makeRoom(sellerA,20), sudden=await makeRoom(sellerB,30);
 const prepare=(x,mode,seconds,inc=100)=>w('browser_prepare_v2',x.room,x.seller,x.listing,2000,mode,seconds,inc);
 const bv=(x,who)=>w('browser_actor',x.room,who);
 assert.equal((await bv(anti,sellerA)).enhancedBidding,true);
 assert.equal(await prepare(anti,'invalid',10),null);
 assert.equal(await prepare(anti,'anti_snipe',5),null);
 assert.equal(await prepare(anti,'anti_snipe',10,99),null);
 assert.equal(await w('browser_prepare_v2',anti.room,buyerA,anti.listing,2000,'anti_snipe',60,100),null);
 const a=await prepare(anti,'anti_snipe',60);
 assert.equal(a.timerMode,'anti_snipe');
 assert.equal((await prepare(anti,'anti_snipe',60)).roundId,a.roundId);
 assert.equal(await prepare(anti,'sudden_death',60),null);
 assert.equal(await prepare(anti,'anti_snipe',30),null);
 assert.equal((await bv(anti,buyerA)).durationSeconds,60);
 const s=await prepare(sudden,'sudden_death',30,200);
 await publish(anti,a.roundId); await publish(sudden,s.roundId);
 await assertTimer(a.roundId,'anti_snipe',60,0);
 await assertTimer(s.roundId,'sudden_death',30,0);
 assert.equal((await bv(sudden,buyerA)).incrementCents,200);

 const max=(round,b,n,cents)=>w('write_bid_v2',round,b,id(n),cents,true);
 assert.equal(await max(a.roundId,unverified,110,3000),false);
 assert.equal(await max(a.roundId,sellerA,110,3000),false);
 assert.equal(await max(a.roundId,buyerA,110,3000),true);
 assert.equal(await max(a.roundId,buyerA,110,3000),true);
 assert.equal(await max(a.roundId,buyerA,110,3200),false);
 assert.equal(await max(a.roundId,buyerB,110,3000),false);
 assert.equal((await bv(anti,buyerA)).yourMaxCents,3000);
 assert.equal((await bv(anti,buyerB)).yourMaxCents,null);
 assert.equal((await bv(anti,sellerA)).yourMaxCents,null);
 assert.equal((await bv(anti,buyerA)).currentCents,2000);
 assert.equal((await bv(anti,buyerB)).leading,false);
 assert.equal(await w('write_bid',a.roundId,buyerB,id(111),2300),true);
 assert.equal((await bv(anti,buyerA)).currentCents,2400);
 assert.equal((await bv(anti,buyerA)).leading,true);
 assert.equal(await max(a.roundId,buyerB,112,3000),true);
 assert.equal((await bv(anti,buyerA)).currentCents,3000);
 assert.equal((await bv(anti,buyerA)).leading,true); // earliest cap wins tie
 assert.equal((await bv(anti,buyerB)).yourMaxCents,3000);
 assert.equal(await max(a.roundId,buyerA,113,3500),true);
 assert.equal((await bv(anti,buyerA)).currentCents,3000); // no self-raise
 await assert.rejects(db.query("update soldkicks_auction_direct.multi_live_rounds set closes_at=closes_at+interval '5 seconds',extension_count=extension_count+1 where round_id=$1",[a.roundId]),/immutable/);

 // Move the clock only in these disposable fixture rows; writes and claims use real server time.
 const remaining=async(round,seconds)=> {
   await db.exec('alter table soldkicks_auction_direct.multi_live_rounds disable trigger multi_live_round_fence');
   await db.query(`update soldkicks_auction_direct.multi_live_rounds
      set opened_at=statement_timestamp()+make_interval(secs=>$2::int-duration_seconds-5*extension_count),
          closes_at=statement_timestamp()+make_interval(secs=>$2::int)
      where round_id=$1`,[round,seconds]);
   await db.exec('alter table soldkicks_auction_direct.multi_live_rounds enable trigger multi_live_round_fence');
 };
 await remaining(a.roundId,2);
 assert.equal(await max(a.roundId,buyerA,114,3600),true);
 await assertTimer(a.roundId,'anti_snipe',60,0); // hidden-only cap raise never extends
 assert.equal(await max(a.roundId,buyerB,115,4000),true);
 const extended=await assertTimer(a.roundId,'anti_snipe',60,1);
 assert.equal(await max(a.roundId,buyerB,115,4000),true);
 assert.equal((await assertTimer(a.roundId,'anti_snipe',60,1)).closes_at.toISOString(),extended.closes_at.toISOString());
 assert.equal((await bv(anti,buyerB)).currentCents,3700);
 assert.equal((await w('acquire_mapped_round',anti.room,a.roundId)).outcome,'not_due');

 await remaining(s.roundId,2);
 assert.equal(await max(s.roundId,buyerA,116,3000),true);
 assert.equal(await w('write_bid',s.roundId,buyerB,id(117),2100),false);
 assert.equal(await w('write_bid',s.roundId,buyerB,id(117),2200),true);
 await assertTimer(s.roundId,'sudden_death',30,0);
 assert.equal((await bv(sudden,buyerA)).currentCents,2400);
 await remaining(s.roundId,-1);
 assert.equal(await max(s.roundId,buyerB,118,4000),false);
 const claim=await w('acquire_mapped_round',sudden.room,s.roundId);
 assert.equal(claim.outcome,'claimed');
 assert.equal((await w('acquire_mapped_round',sudden.room,s.roundId)).claimKey,claim.claimKey);
 const exact=await w('read_exact_claim',s.roundId,claim.claimKey);
 assert.equal(exact.sellerAccount,sudden.acct);
 assert.equal(exact.buyerId,buyerA);
 assert.equal(exact.amountCents,2400); // never charge the private $30 ceiling
 assert.equal(exact.feeCents,168);

 for(const role of ['anon','authenticated','service_role']){
   await db.exec('set role '+role);
   await assert.rejects(db.query('select * from soldkicks_auction_direct.multi_live_proxy_offers'),/permission denied/);
   if(role!=='service_role')await assert.rejects(max(a.roundId,buyerB,120,5000),/permission denied/);
   await db.exec('reset role');
 }
 console.log('Independent auction Batch 1: legacy continuity, private ceilings, exact retries, monotonic clearing, both timers, winner pricing and role isolation passed.');
}finally{await db.close();}
