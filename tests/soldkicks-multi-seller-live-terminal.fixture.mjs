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
 await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-live-auction-writers.sql'));
 await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-live-terminal.sql'));
 await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-order-evidence.sql'));
 for(const file of ['live-browser','live-entry-holds','live-stock-release'])
  await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-'+file+'.sql'));
 const mode=process.env.TERMINAL_MODE??'paid';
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
 assert.equal(await ready(who,auth),false);
 assert.equal((await writer('read_exact_room_round',room,round)).sellerAccount,a1);
 assert.equal(await writer('read_exact_room_round',otherRoom,round),null);
 assert.equal((await writer('acquire_mapped_round',room,round)).outcome,'not_due');
 const entry=(b,stripeMode=true,cap=0,account=a1)=>writer('record_entry',round,b,account,
  'cus_Fixture'+b.slice(-3),'pm_Fixture'+b.slice(-3),'pi_EntryFixture'+b.slice(-3),stripeMode,'usd','canceled',1000,cap);
 assert.equal(await writer('write_bid',round,who,id(150),1300),false);
 assert.equal(await entry(who,false),false);
 assert.equal(await entry(who,true,1),false);
 assert.equal(await entry(who,true,0,a2),false);
 assert.equal(await entry(who),true);
 assert.equal(await entry(who2),true);
 if(mode!=='no_bid'){
 assert.equal(await writer('write_bid',round,who,id(150),1300),true);
 assert.equal(await writer('write_bid',round,who,id(150),1300),true);
 assert.equal(await writer('write_bid',round,who2,id(151),1399),false);
 assert.equal(await writer('write_bid',round,who2,id(151),1400),true);
 assert.equal(await writer('write_bid',round,who,id(150),1500),false);
 }
 await db.exec('reset role');
 await assert.rejects(db.query("update public.sneaker_listings set status='sold' where id=$1",[lot]),/Inventory is reserved/);
 await assert.rejects(db.query("update public.live_streams set pinned_listing_id=$2 where id=$1",[room,lot]),/Inventory is reserved/);
 await assert.rejects(rpc('retire_multi_seller_admission_v1',one,room,round),/verified terminal/);
 // Disposable fixture clock advance only.
 await db.exec('alter table soldkicks_auction_direct.multi_live_rounds disable trigger multi_live_round_fence');
 await db.query("update soldkicks_auction_direct.multi_live_rounds set opened_at=now()-interval '6 minutes',closes_at=now()-interval '1 minute' where round_id=$1",[round]);
 await db.exec('alter table soldkicks_auction_direct.multi_live_rounds enable trigger multi_live_round_fence;update soldkicks_auction_direct.multi_live_writer_control set intake_open=false;set role service_role');
 assert.equal(await writer('write_bid',round,who,id(152),1700),false);
 const release=async(roomId=room,roundId=round)=>writer('release_unpaid_stock',roomId,roundId);
 const releasable=(limit=3)=>writer('list_unpaid_stock_releases',limit);
 const exactWork=[{roomId:room,roundId:round}];
 if(mode==='no_bid'){
  assert.equal(await release(), 'review'); // close has not been classified yet
  assert.equal((await writer('acquire_mapped_round',room,round)).outcome,'no_bid');
  assert.equal(await release(otherRoom),'review');
  await db.exec('reset role');
  // An exact bound Intent without authoritative cancellation proof must keep stock fenced.
  await db.query(`insert into soldkicks_auction_direct.multi_live_entry_hold_attempts
   (round_id,buyer_id,consent_id,seller_account,customer_id,method_id,intent_id,reserved_at,confirm_guard_until)
   select round_id,buyer_id,consent_id,seller_account,customer_id,method_id,'pi_StillPendingFixture',now()-interval '1 minute',now()
   from soldkicks_auction_direct.multi_live_buyer_proofs where round_id=$1 and buyer_id=$2`,[round,who]);
  await db.exec('set role authenticated');
  await assert.rejects(release(),/permission denied/);
  await db.exec('reset role;set role service_role');
  assert.equal(await release(),'review');
  assert.deepEqual(await releasable(),[]);
  await db.exec('reset role');
  await db.query("update soldkicks_auction_direct.multi_live_entry_hold_attempts set finished_at=now() where round_id=$1",[round]);
  await db.query("update public.sneaker_listings set moderated_at=now() where id=$1",[lot]);
  await db.exec('set role service_role');
  assert.equal(await release(),'review'); // even terminal no-bid cannot release a gated lot
  await db.exec('reset role');
  await db.query("update public.sneaker_listings set moderated_at=null where id=$1",[lot]);
  await db.exec('set role service_role');
  assert.deepEqual(await releasable(),exactWork);
  assert.deepEqual(await releasable(100),[]);
  assert.equal(await release(),'released');
  assert.deepEqual(await releasable(),[]);
  assert.equal(await release(),'duplicate');
  await db.exec('reset role');
  const evidence=(await db.query(`select reason,terminal_event,
    (select count(*)::int from soldkicks_auction_direct.multi_live_entry_hold_attempts) as attempts,
    (select count(*)::int from soldkicks_auction_direct.multi_live_stock_locks) as locks,
    (select retired_at is not null from soldkicks_auction_direct.multi_seller_round_admissions_v1 where round_id=$1) as retired
    from soldkicks_auction_direct.multi_live_stock_releases where round_id=$1`,[round])).rows[0];
  assert.deepEqual(evidence,{reason:'no_bid',terminal_event:null,attempts:1,locks:0,retired:true});
 }else{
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
 if(mode==='moderated')await db.query("update public.sneaker_listings set moderated_at=now() where id=$1",[lot]);
 const action=mode==='zero'?'zero_capture_relist':'paid_order',evt='evt_FixtureMultiPaid';
 await db.exec('set role service_role');
 const commit=(event=evt,kind=action,intent='pi_ExactFixtureIntent')=>writer('consume_verified_terminal',round,claim.claimKey,event,intent,kind);
 assert.equal(await commit(evt,action,'pi_MismatchedFixture'),'review');
 assert.equal(await commit(),mode==='moderated'?'quarantined':'applied');
 assert.equal(await commit(),mode==='moderated'?'quarantined':'duplicate');
 assert.equal(await commit('evt_FixtureReplayed'),mode==='moderated'?'quarantined':'duplicate');
 assert.equal(await commit('evt_FixtureOpposing',action==='paid_order'?'zero_capture_relist':'paid_order'),'review');
 assert.equal(await writer('release_paid_room',round),mode==='paid'?'applied':'review');
 assert.equal(await writer('release_paid_room',round),mode==='paid'?'duplicate':'review');
 assert.equal(await writer('reserve_provider_lane',round,claim.claimKey,'confirm','soldkicks-auction-v1-confirm-'+'d'.repeat(64),'pi_ExactFixtureIntent'),false);
 assert.equal(await writer('bind_provider_intent',round,claim.claimKey,'pi_ExactFixtureIntent'),false);
 assert.equal((await db.query('select * from public.soldkicks_auction_multi_live_list_due_rounds(3)')).rows.length,0);
 await db.exec('reset role');
 const result=(await db.query(`select
   (select count(*) from public.orders)::int orders,
   (select count(*) from soldkicks_auction_direct.claims)::int pilot,
   (select count(*) from soldkicks_auction_direct.multi_live_disposition)::int dispositions,
   (select count(*) from soldkicks_auction_direct.multi_live_terminal_events)::int events,
   (select count(*) from soldkicks_auction_direct.multi_live_apply_permit)::int permits,
   (select count(*) from soldkicks_auction_direct.multi_live_stock_locks)::int stock`)).rows[0];
 assert.deepEqual(result,{orders:mode==='paid'?1:0,pilot:0,dispositions:1,events:2,permits:0,stock:1});
 assert.equal((await db.query('select retired_at is not null as retired from soldkicks_auction_direct.multi_seller_round_admissions_v1 where round_id=$1',[round])).rows[0].retired,mode==='paid');
 if(mode==='paid'){
  const order=(await db.query("select id,buyer_id,seller_id,stripe_account_id,amount_cents,fee_cents,payment_livemode,shipping,status from public.orders")).rows[0];
  assert.deepEqual({...order,id:null},{id:null,buyer_id:who2,seller_id:one,stripe_account_id:a1,amount_cents:1400,fee_cents:98,payment_livemode:true,shipping:ship,status:'awaiting_shipment'});
  assert.equal((await db.query("select status from public.sneaker_listings where id=$1",[lot])).rows[0].status,'sold');
  const read=(actor,orderId=order.id)=>rpc('read_multi_seller_order_evidence',orderId,actor);
  await db.exec('set role authenticated');
  await assert.rejects(read(who2),/permission denied/);
  await db.exec('reset role;set role service_role');
  const receipt={orderId:order.id,roundId:round,claimKey:claim.claimKey,buyerId:who2,sellerId:one,sellerAccount:a1,
    intentId:'pi_ExactFixtureIntent',customerId:'cus_Fixture078',paymentMethodId:'pm_Fixture078',
    amountCents:1400,feeCents:98,paymentLivemode:true};
  assert.deepEqual(await read(who2),receipt);
  assert.deepEqual(await read(one),receipt);
  for(const outsider of [who,legacy,two,unknown])assert.equal(await read(outsider),null);
  assert.equal(await read(who2,id(148)),null);
  await db.exec('reset role');
  await assert.rejects(db.query("update public.orders set shipping='{}'::jsonb where id=$1",[order.id]),/immutable/);
  await assert.rejects(db.query("delete from public.orders where id=$1",[order.id]),/Retain/);
 }else{
  assert.equal((await db.query("select status from public.sneaker_listings where id=$1",[lot])).rows[0].status,'queued');
  const outcome=mode==='zero'?'zero_capture_fenced':'quarantined';
  assert.equal((await db.query('select outcome from soldkicks_auction_direct.multi_live_disposition')).rows[0].outcome,outcome);
 }
 await db.exec('reset role');
 for(const file of ['live-proxy-timers','live-seller-payment-notice'])
   await db.exec(sql('../supabase/release-candidates/soldkicks-multi-seller-'+file+'.sql'));
 // Fixture-only browser availability, not a production eligibility change.
 await db.exec("create or replace function soldkicks_auction_direct.multi_live_browser_enabled() returns boolean language sql stable as 'select true'; set role service_role");
 const sellerView=actor=>writer('browser_actor',room,actor);
 assert.equal((await sellerView(one)).sellerPaymentFailure,mode==='zero'?'relist_pending':null);
 assert.equal((await sellerView(who2)).sellerPaymentFailure,null);
 if(mode==='zero'){
  await db.exec('reset role');
  await db.query("update public.live_streams set status='ended' where id=$1",[room]);
  await db.exec('set role service_role');
  assert.equal((await sellerView(one)).roomLive,false);
  assert.equal((await sellerView(one)).sellerPaymentFailure,'relist_pending');
  assert.equal((await sellerView(who2))?.sellerPaymentFailure??null,null);
  assert.equal(await sellerView(two),null);
 }
 assert.deepEqual(await releasable(),mode==='zero'?exactWork:[]);
 assert.equal(await release(),mode==='zero'?'released':'review');
 if(mode==='zero'){
  assert.equal((await sellerView(one)).sellerPaymentFailure,'relist_ready');
  assert.equal((await sellerView(who2))?.sellerPaymentFailure??null,null);
  assert.equal(await sellerView(two),null);
  assert.equal(await release(),'duplicate');
  assert.equal(await commit(evt),'duplicate');
  assert.equal(await commit('evt_FixtureAfterRelease'),'duplicate');
  assert.equal(await commit('evt_FixtureWrongAfterRelease','paid_order'),'review');
  await db.exec('reset role');
  const released=(await db.query(`select reason,terminal_event,
    (select count(*)::int from soldkicks_auction_direct.multi_live_claims) as claims,
    (select count(*)::int from soldkicks_auction_direct.multi_live_terminal_events) as events,
    (select count(*)::int from soldkicks_auction_direct.multi_live_stock_locks) as locks
    from soldkicks_auction_direct.multi_live_stock_releases where round_id=$1`,[round])).rows[0];
  assert.deepEqual(released,{reason:'verified_zero_capture',terminal_event:evt,claims:1,events:3,locks:0});
 }
 }
 console.log('Independent terminal fixture passed: '+mode);
}finally{await db.close();}
