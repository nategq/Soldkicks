// Isolated fixture; no application/provider network activity or private data.
import assert from 'node:assert/strict';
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
 const stage=(seller=one,hostRoom=room,roundId=round,listing=lot,opening=1900)=>
  rpc('stage_multi_seller_admission_v1',seller,hostRoom,roundId,listing,opening);
 const observe=(p=one,r=room,n=round)=>rpc('read_multi_seller_admission_v1',r,n,p);
 const retire=(p=one,r=room,n=round)=>rpc('retire_multi_seller_admission_v1',p,r,n);
 assert.equal(await stage(),null); // Separate preparation gate starts closed.
 await db.exec('reset role; update soldkicks_auction_direct.multi_seller_admission_control_v1 set preparation_open=true; set role service_role;');
 assert.equal(await stage(two),null);
 assert.equal(await stage(one,room,round,otherLot),null);
 assert.equal(await stage(one,room,round,lot,499),null);
 const prepared=await stage();
 assert.deepEqual({...prepared,serverNow:null},{roomId:room,roundId:round,state:'preparing',
   serverNow:null,startsAt:null,endsAt:null,openingCents:1900,canBid:false,readyToBid:false});
 assert.ok(Number.isFinite(Date.parse(prepared.serverNow)));
 assert.equal((await stage()).roundId,round); // Exact retry only.
 assert.equal(await stage(one,room,round,lot,2000),null);
 assert.equal(await observe(two),null);
 assert.equal(await observe(one,otherRoom),null);
 assert.equal((await observe(one,room,null)).roundId,round);
 assert.equal(await freeze(one,room,wrongRound,lot),true);
 assert.equal(await stage(one,room,wrongRound,lot),null); // Pending room/lot cannot be reused.
 assert.equal(await retire(two),false);
 await db.exec('reset role');
 await assert.rejects(db.query('update soldkicks_auction_direct.multi_seller_round_admissions_v1 set opening_cents=2300'),/immutable/);
 await db.exec('update soldkicks_auction_direct.multi_seller_admission_control_v1 set preparation_open=false; set role service_role;');
 assert.equal(await retire(),true);
 assert.equal(await retire(),true);
 assert.equal((await observe()).state,'retired');
 assert.equal(await stage(one,room,wrongRound,lot),null);
 await db.exec('reset role; set role authenticated');
 await assert.rejects(observe(),/permission denied/);
 await db.exec('reset role; set role service_role');
 assert.equal(await approve(one,a1,false),true);
 assert.equal((await binding(one)).approved,false);
 assert.equal((await route(room,round)).accountId,a1); // historic settlement route survives revocation
 assert.equal(await freeze(one,room,id(99),lot),false);
 await db.exec('reset role');
 await assert.rejects(db.query("update soldkicks_auction_direct.multi_seller_bindings set account_id=$2 where seller_id=$1",[one,'acct_AttemptRedirect']),/cannot be redirected/);
 await assert.rejects(db.query('update soldkicks_auction_direct.multi_seller_round_map set account_id=$2 where round_id=$1',[round,a2]),/must be retained/);
 await db.exec('set role authenticated');
 await assert.rejects(enrollment(one),/permission denied/);
 await assert.rejects(route(room,round),/permission denied/);
 await db.exec('reset role');
 const counts=(await db.query("select (select count(*) from public.orders)::int orders,(select count(*) from soldkicks_auction_direct.claims)::int claims,(select count(*) from soldkicks_auction_direct.due_rounds)::int rounds,(select count(*) from soldkicks_auction_direct.multi_seller_round_map)::int maps")).rows[0];
 assert.deepEqual(counts,{orders:0,claims:0,rounds:0,maps:2});
 console.log('Multi-seller SQL: closed defaults, immutable mapping, staged admission, retirement and scope guards passed');
}finally{await db.close();}
