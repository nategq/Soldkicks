// Isolated fixture; no application/provider network activity or private data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const sql=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [legacy,one,two,unknown,room,otherRoom,lot,otherLot,round,wrongRound]=Array.from({length:10},(_,i)=>id(i+1));
const a1='acct_MultiSellerFixture1',a2='acct_MultiSellerFixture2';
const scope='soldkicks_live_direct_marketplace_v1';
const db=new PGlite();
try{
 await db.exec(sql('./fixtures/soldkicks-auction-production/baseline.sql'));
 await db.exec(sql('./fixtures/soldkicks-auction-production/production-triggers.sql'));
 await db.exec('create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean default false);');
 for(const [i,x] of [legacy,one,two,unknown].entries()){
  await db.query('insert into marketplace_profiles(id,username) values($1,$2)',[x,'fixture-'+i]);
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,case when $3 then now() end)',[x,'fixture-'+i+'@example.test',x!==unknown]);
 }
 await db.query("insert into soldkicks_live_direct_seller_pilot(profile_id,consent_version,consent_at,stripe_account_id) values($1,'soldkicks-live-direct-onboarding-v1',now(),'acct_1Uk6uMQ6vSdwFPCm')",[legacy]);
 await db.exec("set soldkicks.auction_claims_install_scope='aloahvgxogdhyflipppr:canonical-claims-only-v1';");
 for(const file of ['claims-bootstrap','due-round','writer','pipeline','durable-settlement','order-handoff','stock-gate','legacy-fence','pilot-host'])
  await db.exec(sql('../supabase/release-candidates/soldkicks-live-direct-auction-'+file+'.sql'));
 await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-auction-enrollment.sql'));
 await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-admission-v1.sql'));
 await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-live-auction-writers.sql'));
 await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-live-terminal.sql'));
 await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-live-winner-auth.sql'));
 const setupOnly=process.argv.includes('--setup-only');
 if(setupOnly){
   for(const lane of ['browser','entry-holds','setup-only-bids','setup-only-bidding'])
     await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-live-'+lane+'.sql'));
 }
 const rpc=async(n,...args)=>(await db.query('select public.soldkicks_auction_'+n+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') v',args)).rows[0].v;
 const reserve=seller=>rpc('reserve_multi_seller',seller,scope);
 const enrollment=seller=>rpc('read_multi_seller_enrollment',seller);
 const binding=seller=>rpc('read_multi_seller_binding',seller);
 const bind=(seller,k,acct)=>rpc('bind_multi_seller',seller,k,acct);
 const approve=(seller,acct,yes)=>rpc('record_multi_seller_eligibility',seller,acct,yes);
 const freeze=(seller,hostRoom,roundId,listing)=>rpc('freeze_multi_seller_round',seller,hostRoom,roundId,listing);
 const route=(hostRoom,roundId)=>rpc('read_multi_seller_round',hostRoom,roundId);
 // Fresh install is dormant. No duplicate legacy/pilot registration.
 await db.exec('set role service_role');
 assert.equal(await enrollment(one),null);
 assert.equal(await reserve(one),null);
 await assert.rejects(db.query('select * from soldkicks_auction_direct.multi_seller_bindings'),/permission denied/);
 await db.exec('reset role; update soldkicks_auction_direct.multi_seller_mode set onboarding_open=true; set role service_role;');
 assert.deepEqual(await enrollment(legacy),{sellerId:legacy,state:'existing_connection_review'});
 assert.equal(await reserve(legacy),null);
 assert.equal(await enrollment(unknown),null);
 assert.equal(await rpc('reserve_multi_seller',one,'incorrect-consent'),null);
 assert.deepEqual(await enrollment(one),{sellerId:one,state:'not_enrolled'});
 const op=await reserve(one),tp=await reserve(two);
 assert.equal(typeof op.reservedAt,'string');assert.equal(op.state,'reserved');
 assert.deepEqual(await reserve(one),op);
 assert.equal(await bind(one,tp.requestKey,a1),false);
 assert.equal(await bind(one,op.requestKey,'acct_1UhWcfL3kS8Xmdg8'),false);
 assert.equal(await bind(one,op.requestKey,'acct_1Uk6uMQ6vSdwFPCm'),false);
 assert.equal(await bind(one,op.requestKey,a1),true);
 assert.equal(await bind(one,op.requestKey,a1),true);
 assert.equal(await bind(one,op.requestKey,a2),false);
 assert.equal(await bind(two,tp.requestKey,a1),false);
 assert.equal(await bind(two,tp.requestKey,a2),true);
 assert.equal((await enrollment(one)).state,'bound');
 assert.equal((await binding(one)).approved,false);
 assert.equal(await approve(one,a2,true),false);
 assert.equal(await approve(one,a1,true),true);
 assert.deepEqual(await binding(one),{sellerId:one,accountId:a1,scope,kind:'independent',approved:true,tradeAllowed:true});
 await db.exec('reset role');
 for(const [seller,r,l] of [[one,room,lot],[two,otherRoom,otherLot]]){
  await db.query("insert into public.live_streams(id,seller_id,status,title) values($1,$2,'preparing','Fixture')",[r,seller]);
  await db.query("insert into public.sneaker_listings(id,seller_id,listing_type,status,photo_urls,price_cents,brand,model_name,us_size,size_system) values($1,$2,'live_auction','queued',array['shoe.webp'],500,'Fixture','Pair',10,'US')",[l,seller]);
 }
 assert.equal(await freeze(one,room,round,lot),false);
 await db.exec('update soldkicks_auction_direct.multi_seller_mode set round_mapping_open=true; set role service_role;');
 assert.equal(await freeze(one,otherRoom,round,lot),false);
 assert.equal(await freeze(one,room,round,otherLot),false);
 assert.equal(await freeze(two,otherRoom,round,otherLot),false); // No eligibility attestation.
 assert.equal(await freeze(one,room,round,lot),true);
 assert.equal(await freeze(one,room,round,lot),true);
 assert.equal(await freeze(two,otherRoom,round,otherLot),false);
 assert.deepEqual(await route(room,round),{roomId:room,roundId:round,sellerId:one,accountId:a1,kind:'independent',immutable:true});
 assert.equal(await route(otherRoom,round),null);
 assert.equal(await rpc('read_multi_seller_claim',round,wrongRound),null);

 const writer=(n,...args)=>rpc('multi_live_'+n,...args);
 const who=id(77),who2=id(78),auth=id(79),auth2=id(80);
 const ship={name:'Synthetic Buyer',address:{line1:'1 Fixture Lane',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
 const ready=(b,c,proof=ship)=>writer('record_ready',room,round,b,c,a1,'cus_Fixture'+b.slice(-3),'seti_Fixture'+b.slice(-3),'pm_Fixture'+b.slice(-3),proof);
 const publish=()=>writer('publish',one,room,round);
 await db.exec('reset role');
 for(const [i,b] of [who,who2].entries()){
  await db.query('insert into public.marketplace_profiles(id,username) values($1,$2)',[b,'buyer-writer-'+i]);
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[b,'fixture-buyer-'+i+'@example.test']);
 }
 await db.query("update public.live_streams set status='live' where id=$1",[room]);
 await db.exec('update soldkicks_auction_direct.multi_seller_admission_control_v1 set preparation_open=true;set role service_role');
 assert.equal((await rpc('stage_multi_seller_admission_v1',one,room,round,lot,1300)).state,'preparing');
 assert.equal(await ready(who,auth),false); // independent writer gate off
 assert.equal(await publish(),false);
 await db.exec('reset role;update soldkicks_auction_direct.multi_live_writer_control set intake_open=true;set role service_role');
 assert.equal(await ready(who,auth,{}),false);
 assert.equal(await ready(who,auth),true);
 assert.equal(await ready(who,auth),true);
 assert.equal(await ready(who,id(88)),false);
 assert.equal(await ready(who2,auth2),true);
 assert.equal(await publish(),false); // no SQL row or env alone can make the writer charge-ready
 assert.equal(await writer('assert_scope','acct_1UhWcfL3kS8Xmdg8','settlement'),null);
 await db.exec('reset role');
 // Test the otherwise unreachable writer using local-only settlement attestation.
 await db.exec("create or replace function public.soldkicks_auction_multi_live_assert_scope(p_platform text,p_purpose text) returns jsonb language sql immutable security definer as $$select jsonb_build_object('state','multi_seller_runtime_verified','databaseRef','aloahvgxogdhyflipppr','purpose',p_purpose)$$;set role service_role");
 assert.equal(await publish(),true);
 assert.equal(await publish(),false);
 if(setupOnly){
   await db.exec('reset role');
   await assert.rejects(db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-live-setup-only-bidding.sql')), /Drain ordinary rounds/);
   await db.exec('rollback; set role service_role');
 }
 assert.equal(await ready(who,auth),false);
 assert.equal((await writer('read_exact_room_round',room,round)).sellerAccount,a1);
 assert.equal(await writer('read_exact_room_round',otherRoom,round),null);
 assert.equal((await writer('acquire_mapped_round',room,round)).outcome,'not_due');
 const entry=(b,stripeMode=true,cap=0,account=a1)=>writer('record_entry',round,b,account,
  'cus_Fixture'+b.slice(-3),'pm_Fixture'+b.slice(-3),'pi_EntryFixture'+b.slice(-3),stripeMode,'usd','canceled',1000,cap);
 if(setupOnly){
   assert.equal(await writer('reserve_entry_hold',round,who),null);
   assert.equal(await writer('write_bid',round,id(111),id(150),1300),false);
 }else{
 assert.equal(await writer('write_bid',round,who,id(150),1300),false);
 assert.equal(await entry(who,false),false);
 assert.equal(await entry(who,true,1),false);
 assert.equal(await entry(who,true,0,a2),false);
 assert.equal(await entry(who),true);
 assert.equal(await entry(who2),true);
 }
 assert.equal(await writer('write_bid',round,who,id(150),1300),true);
 assert.equal(await writer('write_bid',round,who,id(150),1300),true);
 assert.equal(await writer('write_bid',round,who2,id(151),1399),false);
 assert.equal(await writer('write_bid',round,who2,id(151),1400),true);
 assert.equal(await writer('write_bid',round,who,id(150),1500),false);
 await db.exec('reset role');
 await assert.rejects(db.query("update public.sneaker_listings set status='sold' where id=$1",[lot]),/Inventory is reserved/);
 await assert.rejects(db.query("update public.live_streams set pinned_listing_id=$2 where id=$1",[room,lot]),/Inventory is reserved/);
 await assert.rejects(rpc('retire_multi_seller_admission_v1',one,room,round),/verified terminal/);
 // Disposable fixture clock advance only.
 await db.exec('alter table soldkicks_auction_direct.multi_live_rounds disable trigger multi_live_round_fence');
 await db.query("update soldkicks_auction_direct.multi_live_rounds set opened_at=now()-interval '6 minutes',closes_at=now()-interval '1 minute' where round_id=$1",[round]);
 await db.exec('alter table soldkicks_auction_direct.multi_live_rounds enable trigger multi_live_round_fence;set role service_role');
 const claim=await writer('acquire_mapped_round',room,round);
 assert.equal(claim.outcome,'claimed');
 assert.equal((await writer('acquire_mapped_round',room,round)).claimKey,claim.claimKey);
 const exact=await writer('read_exact_claim',round,claim.claimKey);
 assert.equal(exact.buyerId,who2);assert.equal(exact.sellerAccount,a1);
 assert.equal(exact.amountCents,1400);assert.equal(exact.feeCents,98);assert.equal(Object.hasOwn(exact,'shipping'),false);
 const key='soldkicks-auction-v1-create-'+'a'.repeat(64);
 assert.equal(await writer('reserve_provider_lane',round,claim.claimKey,'create',key,null),true);
 assert.equal(await writer('bind_provider_intent',round,claim.claimKey,'pi_ExactFixtureIntent'),true);
 assert.equal(await writer('bind_provider_intent',round,claim.claimKey,'pi_OtherFixtureIntent'),false);
 await db.exec('reset role;set role authenticated');
 await assert.rejects(writer('read_exact_claim',round,claim.claimKey),/permission denied/);
 await db.exec('reset role');

 const intent='pi_ExactFixtureIntent', method=exact.paymentMethodId;
 const bound=(b=who2,r=room,n=round)=>writer('read_winner_auth_claim',r,n,b);
 const k='soldkicks-win-auth-v1-'+createHash('sha256').update([round,claim.claimKey,intent,a1,method].join(':')).digest('hex');
 const lease=(b=who2,i=intent,key=k)=>writer('reserve_winner_auth',room,round,b,claim.claimKey,i,key);
 const observed=(live=true,status='succeeded',received=1400,account=a1,card=method,capturable=0)=>
  writer('complete_winner_auth',room,round,who2,claim.claimKey,intent,k,account,card,live,status,received,capturable);
 await db.exec('set role authenticated');
 await assert.rejects(bound(),/permission denied/);
 await db.exec('reset role;set role service_role');
 assert.equal(await bound(who),null);
 assert.equal(await bound(who2,otherRoom),null);
 assert.equal(await bound(who2,room,otherLot),null);
 assert.equal((await bound()).paymentMethodId,method);
 assert.equal(Object.hasOwn(await bound(),'shipping'),false);
 assert.equal(await lease(),false); // No initial confirm attempt yet.
 assert.equal(await writer('reserve_provider_lane',round,claim.claimKey,'confirm','soldkicks-auction-v1-confirm-'+'d'.repeat(64),intent),true);
 assert.equal(await lease(who),false);
 assert.equal(await lease(who2,'pi_InjectedOther'),false);
 assert.equal(await lease(who2,intent,'soldkicks-win-auth-v1-'+'b'.repeat(64)),false);
 assert.equal(await observed(),false);
 assert.equal(await lease(),true);
 assert.equal(await lease(),true);
 await assert.rejects(db.query('select * from soldkicks_auction_direct.multi_live_winner_auth_leases'),/permission denied/);
 await db.exec('reset role');
 // Locally exercise a stale lock without waiting ten hours; never done hosted.
 await db.exec('alter table soldkicks_auction_direct.multi_live_winner_auth_leases disable trigger multi_live_auth_lease_retain');
 await db.exec("update soldkicks_auction_direct.multi_live_winner_auth_leases set created_at=now()-interval '11 hours',expires_at=now()-interval '1 hour'");
 await db.exec('alter table soldkicks_auction_direct.multi_live_winner_auth_leases enable trigger multi_live_auth_lease_retain;set role service_role');
 assert.equal(await lease(),false); // stale confirmation cannot renew money authority
 assert.equal(await observed(false),false);
 assert.equal(await observed(true,'succeeded',1399),false);
 assert.equal(await observed(true,'succeeded',1400,a2),false);
 assert.equal(await observed(true,'succeeded',1400,a1,'pm_InjectedOther'),false);
 assert.equal(await observed(true,'succeeded',1400,a1,method,1),false);
 assert.equal(await observed(true,'processing',0),true);
 assert.equal(await observed(),true);
 assert.equal(await observed(),true);
 assert.equal(await observed(true,'processing',0),false);
 assert.equal(await lease(),false);
 await db.exec('reset role');
 assert.equal((await db.query('select count(*)::int n from public.orders')).rows[0].n,0);
 assert.equal((await db.query('select count(*)::int n from soldkicks_auction_direct.multi_live_disposition')).rows[0].n,0);
 assert.equal((await db.query('select count(*)::int n from soldkicks_auction_direct.multi_live_winner_auth_leases')).rows[0].n,1);
 assert.equal((await db.query('select count(*)::int n from soldkicks_auction_direct.multi_live_winner_auth_observations')).rows[0].n,2);
 const commit=(event,action='paid_order')=>writer('consume_verified_terminal',round,claim.claimKey,event,intent,action);
 assert.equal(await commit('evt_FixtureMulti3DS'),'applied'); // only signed terminal port creates order
 assert.equal(await commit('evt_FixtureMulti3DS'),'duplicate');
 assert.equal(await commit('evt_FixtureWrongZero','zero_capture_relist'),'review');
 assert.equal(await bound(),null);
 assert.equal(await lease(),false);
 assert.equal(await observed(),false);
 const result=(await db.query("select (select count(*) from public.orders)::int orders,(select count(*) from soldkicks_auction_direct.multi_live_stock_locks)::int reserved")).rows[0];
 assert.deepEqual(result,{orders:1,reserved:1});
 if(setupOnly){
   await db.exec('reset role');
   await db.query(`insert into soldkicks_auction_direct.multi_live_entry_hold_attempts
     (round_id,buyer_id,consent_id,seller_account,customer_id,method_id,intent_id,reserved_at,confirm_guard_until)
     values($1,$2,$3,$4,$5,$6,'pi_FixtureUnclosedLegacy',now()-interval '10 minutes',now()-interval '5 minutes')`,
     [round,who,auth,a1,'cus_Fixture'+who.slice(-3),'pm_Fixture'+who.slice(-3)]);
   await assert.rejects(db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-live-setup-only-bidding.sql')), /Drain ordinary rounds/);
   await db.exec('rollback; set role authenticated');
   await assert.rejects(writer('reserve_entry_hold',round,who),/permission denied/);
   await db.exec('reset role; set role service_role');
   assert.equal(await writer('reserve_entry_hold',round,who),null);
 }
 console.log('Independent winner 3DS lease, readback and signed terminal boundary passed.');
}finally{await db.close();}
