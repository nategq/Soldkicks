// Synthetic fixture using reconstructed constraints and selected legacy triggers. No production data or connection.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
const moderatorDefinition="(p_actor uuid,p_admin_email text)\nreturns void language plpgsql security definer set search_path='' as $$\nbegin\n  if p_actor is null or nullif(btrim(p_admin_email),'') is null or not exists(\n    select 1 from auth.users u where u.id=p_actor\n      and lower(u.email)=lower(btrim(p_admin_email))\n      and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null\n  ) then raise exception 'Administrator authorization is required'; end if;\nend $$;\n\n";
const pilotOperator=process.env.PILOT_OPERATOR==='1';
const paidPilot=process.env.PAID_PILOT_ADMISSION==='1';
const pilotId='9ed2292f-23c8-45e7-befd-1af15b9d43f6';
const host=pilotOperator||paidPilot?pilotId:'00000000-0000-4000-8000-000000000008';
const presenter=paidPilot?'f15640dd-29a2-41d7-b095-53af68694072':host;
const db=new PGlite();
await db.exec(fs.readFileSync(new URL('./fixtures/soldkicks-auction-production/baseline.sql',import.meta.url),'utf8'));
await db.exec(fs.readFileSync(new URL('./fixtures/soldkicks-auction-production/production-triggers.sql',import.meta.url),'utf8'));
await db.exec(`insert into marketplace_profiles(id,username) values('${host}','fixture-host');
insert into soldkicks_live_direct_seller_pilot(profile_id,consent_version,consent_at,stripe_account_id)
values('${host}','soldkicks-live-direct-onboarding-v1',now(),'acct_1Uk6uMQ6vSdwFPCm');
set soldkicks.auction_claims_install_scope='aloahvgxogdhyflipppr:canonical-claims-only-v1';`);
await db.exec(`create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean not null default false);
create function public.require_marketplace_moderator${moderatorDefinition}`);
const order=['claims-bootstrap','due-round','writer','pipeline','durable-settlement','order-handoff','stock-gate','legacy-fence',
  'pilot-host','buyer-setup','buyer-shipping','terminal-entry','terminal-release','scheduler','actor-projection','paid-moderation-quarantine','quarantined-refund-record'];
if(paidPilot)await db.exec("create schema storage; create table storage.objects(bucket_id text,name text,owner_id text,primary key(bucket_id,name))");
if(paidPilot){
 await db.exec(`create function public.start_marketplace_live_room(p_room uuid,p_seller uuid) returns boolean language sql as $$select true$$;
 create function public.finish_live_room(p_room uuid,p_seller uuid) returns void language plpgsql as $$begin return; end$$;
 create function public.end_flash_bid(p_room uuid,p_seller uuid,p_listing uuid) returns integer language sql as $$select 500$$;
 create function public.start_flash_bid(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer) returns void language plpgsql as $$begin return; end$$;
 create function public.start_flash_bid_with_promo(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer,p_promo text) returns void language plpgsql as $$begin return; end$$;
 create function public.start_automatic_flash_bid(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer,p_promo text) returns void language plpgsql as $$begin return; end$$;`);
 order.push('paid-pilot-admission','paid-pilot-room-fence','entry-hold-recovery','winner-authentication');
}
if(pilotOperator)order.push('pilot-capture-operator');
for(const n of order){try{await db.exec(fs.readFileSync(new URL('../supabase/release-candidates/soldkicks-live-direct-auction-'+n+'.sql',import.meta.url),'utf8'));console.log('ok',n)}catch(e){console.error('fail',n,e.message,e.detail,e.where);process.exit(1)}}
console.log(await db.query(`select
 (select count(*) from pg_tables where schemaname='soldkicks_auction_direct') tables,
 (select count(*) from pg_tables where schemaname='soldkicks_auction_direct' and rowsecurity) rls,
 (select count(*) from pg_proc where proname like 'soldkicks_auction_%' and has_function_privilege('authenticated',oid,'EXECUTE')) auth_fn,
 (select count(*) from pg_proc where proname like 'soldkicks_auction_%' and has_function_privilege('anon',oid,'EXECUTE')) anon_fn`));

const buyers=['00000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000010'];
const account='acct_1Uk6uMQ6vSdwFPCm'; let room='00000000-0000-4000-8000-000000000011',listing='00000000-0000-4000-8000-000000000020';
await db.query("insert into marketplace_profiles(id,username) values($1,'fixture-a'),($2,'fixture-b')",buyers);
const rpc=async(name,args)=>(await db.query('select public.soldkicks_auction_'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 const unrelated='00000000-0000-4000-8000-000000000055';
 const anonymous='00000000-0000-4000-8000-000000000056';
 if (paidPilot) {
   await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'host@example.test',now()),($2,'a@example.test',now()),($3,'b@example.test',now())",[host,...buyers]);
   await db.query("insert into marketplace_profiles(id,username,stripe_account_id,seller_verified) values($1,'separate-primary-owner','acct_OwnerLegacy',true)",[presenter]);
   await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'pilot-operator@example.test',now())",[presenter]);
   await db.query("insert into auth.users(id,email,email_confirmed_at,is_anonymous) values($1,'u@example.test',null,false),($2,'anon@example.test',now(),true)",[unrelated,anonymous]);
   await db.query("insert into marketplace_profiles(id,username) values($1,'fixture-unconfirmed'),($2,'fixture-anonymous')",[unrelated,anonymous]);
   assert.equal(await rpc('prepare_pilot_room',[presenter,account,'Without enrollment']),null);
   await db.query("insert into soldkicks_auction_direct.paid_pilot_host_delegates values($1,$2,$3,'pilot-operator@example.test')",[presenter,host,account]);
   assert.equal(await rpc('prepare_pilot_room',[presenter,account,'No legacy pause']),null);
   await db.exec(`create function public.fixture_pause_legacy() returns trigger language plpgsql as $$begin raise exception 'Legacy bids paused'; end$$;
     create trigger soldkicks_pause_new_bids before insert or update on public.bids for each row execute function public.fixture_pause_legacy();
     alter table public.bids enable always trigger soldkicks_pause_new_bids;`);
   assert.equal(await rpc('assert_pilot_browser_ready',[presenter,account]),true);
   assert.equal(await rpc('assert_pilot_browser_ready',[presenter,'acct_Foreign']),false);
   await db.query("insert into public.live_streams(id,seller_id,status,title) values($1,$2,'preparing','Legacy fixture room')",[room,host]);
   assert.equal(await rpc('prepare_pilot_room',[presenter,account,'Do not attach legacy room']),null);
   assert.equal(await rpc('is_pilot_room',[room,presenter,account]),false);
   await db.query("update public.live_streams set status='ended' where id=$1",[room]);
   await db.exec('set role authenticated');
   await assert.rejects(rpc('prepare_pilot_room',[presenter,account,'Denied']),/permission denied/);
   await db.exec('reset role');
   const made=await rpc('prepare_pilot_room',[presenter,account,'Synthetic live pilot']);
   assert.equal(made.state,'preparing');
   const legacyRoom=room;
   room=made.roomId;
   await db.exec('set role service_role');
   assert.equal(await rpc('is_canonical_paid_room',[room]),true);
   assert.equal(await rpc('is_canonical_paid_room',[legacyRoom]),false);
   const isStart=async id=>(await db.query('select public.start_marketplace_live_room($1,$2) v',[id,host])).rows[0].v;
   assert.equal(await isStart(legacyRoom),true);
   await assert.rejects(isStart(room),/Use Pilot Studio/);
   await assert.rejects(db.query('select public.finish_live_room($1,$2)',[room,host]),/Use Pilot Studio/);
   await assert.rejects(db.query('select public.end_flash_bid($1,$2,$3)',[room,host,listing]),/Use Pilot Studio/);
   await assert.rejects(db.query('select soldkicks_auction_direct.finish_live_room($1,$2)',[room,host]),/permission denied/);
   await db.exec('reset role');
   assert.equal(await rpc('is_pilot_room',[room,presenter,account]),true);
   assert.equal(await rpc('is_pilot_room',[room,presenter,'acct_Foreign']),false);
   assert.deepEqual(await rpc('prepare_pilot_room',[presenter,account,'Do not create duplicate']),made);
   assert.equal(await rpc('enroll_pilot_buyer',[room,buyers[0],presenter,account]),false);
 } else {
   await db.query("insert into public.live_streams(id,seller_id,status,title) values($1,$2,'preparing','Synthetic fixture')",[room,host]);
 }
 if(paidPilot){
   const photo=presenter+'/fixture.webp';
   const payload={brand:'Fixture',model_name:'Auction sneaker',size_system:'US',us_size:10,main_color:'Black',
     condition:'Deadstock',box_status:'OG All',price_cents:500,photos:[photo],authenticity_attested:true};
   const lot=(actor,record=payload)=>rpc('queue_pilot_inventory',[actor,account,record]);
   assert.equal(await lot(presenter),null); // Not in storage.
   await db.query("insert into storage.objects values('sneaker-photos',$1,$2)",[photo,host]);
   assert.equal(await lot(presenter),null); // Even a matching path cannot spoof ownership.
   await db.query("update storage.objects set owner_id=$1 where name=$2",[presenter,photo]);
   assert.equal(await lot(host),null);
   assert.equal(await lot(presenter,{...payload,is_official:true}),null);
   assert.equal(await lot(presenter,{...payload,photos:[photo,photo]}),null);
   await db.exec('set role authenticated');
   await assert.rejects(lot(presenter),/permission denied/);
   await db.exec('reset role');
   listing=await lot(presenter);
   assert.match(listing,/^[a-f0-9-]{36}$/);
   assert.equal(await lot(presenter),listing);
   const queued=(await db.query('select seller_id,status,is_official,live_auto_payment from public.sneaker_listings where id=$1',[listing])).rows[0];
   assert.deepEqual(queued,{seller_id:host,status:'queued',is_official:false,live_auto_payment:false});
 }else{
 await db.query(`insert into public.sneaker_listings
  (id,seller_id,listing_type,status,photo_urls,price_cents,brand,model_name,us_size,size_system)
  values($1,$2,'live_auction','queued',array['shoe.webp'],500,'Fixture','Auction sneaker',10,'US')`,[listing,host]);
 }
 const hostOp=(operation,round=null,item=null,amount=null)=>rpc('pilot_host',[operation,presenter,account,room,round,item,amount,...(operation==='open_broadcast'&&!paidPilot?buyers:[])]);
 assert.equal((await hostOp('open_broadcast')).state,'live');
 if(paidPilot){
   assert.equal(await rpc('pilot_admission_open',[presenter,account]),false);
   assert.equal((await hostOp('prepare',null,listing,1300)).state,'unavailable');
   await db.query("insert into soldkicks_auction_direct.paid_pilot_admission(seller_id,seller_account,admissions_open) values($1,$2,true)",[host,account]);
   assert.equal(await rpc('pilot_admission_open',[presenter,account]),true);
 }
 const {roundId:round}=await hostOp('prepare',null,listing,1300);
 const addr={name:'Synthetic Buyer',address:{line1:'1 Fixture Lane',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
 const view=actor=>rpc('read_actor_view',[room,actor,presenter,account]);
 if (paidPilot) {
   const enroll=(actor,acct=account)=>rpc('enroll_pilot_buyer',[room,actor,presenter,acct]);
   assert.equal((await view(presenter)).requiredCount,1);
   assert.equal((await view(buyers[0])).readyToBid,false);
   assert.equal(await view(unrelated),null);
   assert.equal(await view(anonymous),null);
   assert.equal(await enroll(unrelated),false);
   assert.equal(await enroll(anonymous),false);
   assert.equal(await enroll(host),false);
   assert.equal(await enroll(presenter),false);
   assert.equal(await view(host),null);
   assert.equal((await rpc('pilot_host',['status',host,account,room])).state,'unavailable');
   assert.equal((await rpc('get_pilot_host_room',[presenter,account])).id,room);
   assert.equal(await rpc('get_pilot_host_room',[host,account]),null);
   assert.equal((await rpc('list_pilot_lots',[presenter,account]))[0].id,listing);
   assert.deepEqual(await rpc('list_pilot_lots',[host,account]),[]);
   assert.equal((await db.query('select seller_id from public.live_streams where id=$1',[room])).rows[0].seller_id,host);
   await db.query("update auth.users set email='other@example.test' where id=$1",[presenter]);
   assert.equal((await hostOp('status')).state,'unavailable');
   await db.query("update auth.users set email='pilot-operator@example.test' where id=$1",[presenter]);
   assert.equal(await enroll(buyers[0],'acct_Foreign'),false);
   assert.equal(await rpc('reserve_buyer_setup',[room,round,buyers[0],'cus_Fixture0','soldkicks-direct-auction-card-v1']),null);
   assert.equal((await hostOp('start',round)).state,'awaiting_buyers');
   await db.exec('set role anon');
   await assert.rejects(enroll(buyers[0]),/permission denied/);
   await db.exec('reset role');
   for(const buyer of buyers){assert.equal(await enroll(buyer),true);assert.equal(await enroll(buyer),true)}
   await db.exec('set role service_role');
   await assert.rejects(db.query('select * from soldkicks_auction_direct.paid_pilot_buyers'),/permission denied/);
   await db.exec('reset role');
 }
 const lease=[];
 for(const [i,buyer] of buyers.entries()){
   const customer='cus_Fixture'+i,session='cs_live_Fixture'+i,method='pm_Fixture'+i;
   const setup=await rpc('reserve_buyer_setup',[room,round,buyer,customer,'soldkicks-direct-auction-card-v1']);
   assert.equal(await rpc('bind_buyer_setup',[room,round,buyer,setup.consentId,'cs_test_Forbidden']),false);
   assert.equal(await rpc('bind_buyer_setup',[room,round,buyer,setup.consentId,session]),true);
   assert.equal(await rpc('mark_buyer_setup_ready',[room,round,buyer,setup.consentId,session,'seti_Fixture'+i,method]),true);
   assert.equal((await view(buyer)).readyToBid,false);
   assert.equal(await rpc('save_actor_shipping',[room,round,buyer,presenter,account,addr]),true);
   assert.equal((await view(buyer)).readyToBid,true);
   assert.equal((await view(presenter)).readyCount,i+1);
   lease.push({buyer,consent:setup.consentId,customer,method});
 }
 if (paidPilot) {
   assert.equal((await view(presenter)).readyCount,2);
   const saved=lease[1];
   // The production required-count is one, but the actual two-buyer fixture
   // retains both verified shipping addresses for the winner selection below.
   await db.query("update auth.users set email_confirmed_at=null where id=$1",[saved.buyer]);
   assert.equal((await view(presenter)).readyCount,1);
   await db.query("update auth.users set email_confirmed_at=now() where id=$1",[saved.buyer]);
 }
 const published=await hostOp('start',round);
 assert.equal(published.state,'open');
 for(const [i,{buyer,consent,customer,method}] of lease.entries()){
   if (paidPilot) {
     await db.query("update soldkicks_auction_direct.paid_pilot_admission set admissions_open=false where seller_id=$1",[host]);
     const paused=await rpc('reserve_entry',[round,buyer,consent,account,customer,method]);
     assert.equal(paused.outcome,'verification_required');
     await db.query("update soldkicks_auction_direct.paid_pilot_admission set admissions_open=true where seller_id=$1",[host]);
     const forged=await rpc('reserve_entry',[round,buyer,consent,account,customer,'pm_AnotherBuyer']);
     assert.equal(forged.outcome,'verification_required');
   }
   const attempt=await rpc('reserve_entry',[round,buyer,consent,account,customer,method]);
   assert.equal(attempt.outcome,'reserved');
   if(paidPilot) {
     const hold=[round,buyer,consent,attempt.attemptKey,account,customer,method,'pi_EntryFixture'+i];
     assert.equal(await rpc('bind_entry_hold_intent',hold),true);
     assert.equal(await rpc('bind_entry_hold_intent',[...hold.slice(0,-1),'pi_ForbiddenAlternate']),false);
   }
   const values=[round,buyer,attempt.attemptKey,account,customer,method,'pi_EntryFixture'+i,
    'canceled','usd',1000,1000,0];
   assert.equal((await rpc('record_released_entry',[...values,false,new Date().toISOString()])).outcome,'invalid_proof');
   assert.equal((await rpc('record_released_entry',[...values,true,new Date().toISOString()])).outcome,'released');
   const bid='00000000-0000-4000-8000-00000000000'+(i+1);
   assert.equal((await rpc('write_verified_bid',[round,buyer,bid,1300+i*100])).outcome,'accepted');
 }
 assert.equal((await rpc('acquire_mapped_round',[room,round])).outcome,'not_due');
 // Discardable fixture only: advance time without waiting five minutes.
 await db.exec('alter table soldkicks_auction_direct.due_rounds disable trigger soldkicks_direct_due_round_fence');
 await db.query("update soldkicks_auction_direct.due_rounds set closes_at=clock_timestamp() where round_id=$1",[round]);
 await db.exec('alter table soldkicks_auction_direct.due_rounds enable trigger soldkicks_direct_due_round_fence');
 assert.equal((await db.query('select * from public.soldkicks_auction_list_due_mapped_pilot_rounds($1,$2,3)',[host,account])).rows.length,1);
 const claim=await rpc('acquire_mapped_round',[room,round]);
 assert.equal(claim.outcome,'claimed');
 const winner=await rpc('read_exact_claim',[round,claim.claimKey]);
 assert.equal(winner.buyerId,buyers[1]);assert.equal(winner.amountCents,1400);assert.equal(winner.feeCents,98);
 assert.equal(await rpc('reserve_provider_lane',[round,claim.claimKey,'create','soldkicks-auction-v1-create-'+'a'.repeat(64),null]),true);
 assert.equal(await rpc('bind_provider_intent',[round,claim.claimKey,'pi_WinnerFixture']),true);
 const paid=[round,claim.claimKey,'evt_FixtureSignedWin','pi_WinnerFixture','paid_order'];
if(process.env.LATE_MODERATION==='1'){
 await db.query('update public.sneaker_listings set moderated_at=clock_timestamp() where id=$1',[listing]);
 for(const event of [paid[2],paid[2],'evt_FixtureSignedWinRetry']){
   const replay=[paid[0],paid[1],event,paid[3],paid[4]];
   assert.equal(await rpc('consume_verified_terminal',replay),'quarantined');
 }
 assert.equal(await rpc('consume_verified_terminal',[paid[0],paid[1],'evt_FixtureFalseCanceled',paid[3],'zero_capture_relist']),'review');
 const counts=(await db.query(`select (select count(*) from public.orders)::int orders,
 (select count(*) from soldkicks_auction_direct.terminal_events)::int events,
 (select count(*) from soldkicks_auction_direct.terminal_handoffs)::int handoffs,
 (select count(*) from soldkicks_auction_direct.order_notice_handoffs)::int notices,
 (select count(*) from soldkicks_auction_direct.paid_moderation_quarantine)::int quarantine,
 (select count(*) from soldkicks_auction_direct.winner_stock_reservations)::int stock`)).rows[0];
 assert.deepEqual(counts,{orders:0,events:2,handoffs:1,notices:0,quarantine:1,stock:1});
 assert.equal((await db.query('select stripe_intent from soldkicks_auction_direct.claims')).rows[0].stripe_intent,'pi_WinnerFixture');
 assert.equal(await rpc('release_paid_room',[round]),'review');
 assert.equal(await rpc('reserve_provider_lane',[round,claim.claimKey,'confirm','soldkicks-auction-v1-confirm-'+'b'.repeat(64),'pi_WinnerFixture']),false);
 await db.query('update public.sneaker_listings set moderated_at=null where id=$1',[listing]);
 assert.equal(await rpc('consume_verified_terminal',paid),'quarantined');
 await db.exec('set role service_role');
 await assert.rejects(rpc('apply_paid_handoff',[round]),/permission denied/);
 await assert.rejects(db.query('select * from soldkicks_auction_direct.paid_moderation_quarantine'),/permission denied/);
 await db.exec('reset role');
 const operator='00000000-0000-4000-8000-000000000021', other='00000000-0000-4000-8000-000000000022';
 const mail='owner@example.test',otherMail='other@example.test';
 await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now()),($3,$4,now())",[operator,mail,other,otherMail]);
 await db.exec('set role service_role');
 await assert.rejects(rpc('list_quarantined_captures',[operator,mail]),/authorization is required/i);
 await db.exec('reset role');
 await db.query("insert into soldkicks_auction_direct.paid_capture_operators(actor_id) values($1)",[operator]);
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  await assert.rejects(rpc('list_quarantined_captures',[operator,mail]),/permission denied/);
  await db.exec('reset role');
 }
 await db.exec('set role service_role');
 await assert.rejects(rpc('list_quarantined_captures',[other,otherMail]),/authorization is required/i);
 await assert.rejects(rpc('list_quarantined_captures',[operator,otherMail]),/authorization is required/i);
 await assert.rejects(db.query('select * from soldkicks_auction_direct.quarantined_refund_records'),/permission denied/);
 const queue=await rpc('list_quarantined_captures',[operator,mail]);
 assert.equal(queue.length,1);
 assert.deepEqual(Object.keys(queue[0]).sort(),['createdAt','grossCents','roundId','state']);
 assert.equal(queue[0].grossCents,1400);
 const open=()=>rpc('read_quarantined_capture',[round,operator,mail]);
 assert.equal((await open()).state,'pending');
 assert.equal(await rpc('read_quarantined_capture',[listing,operator,mail]),null);
 const evidence={sellerAccount:account,intentId:'pi_WinnerFixture',chargeId:'ch_FixtureBound',refundId:'re_FixtureManual',
  refundCents:1400,amountRefundedCents:1400,currency:'usd',status:'succeeded',livemode:true,chargeCaptured:true,chargeDisputed:false,singleFullRefund:true};
 if(pilotOperator){
   const scopedOwner='f15640dd-29a2-41d7-b095-53af68694072';
   const sellerEmail='pilot-operator@example.test';
   const eligible=()=>rpc('is_pilot_capture_operator',[scopedOwner,sellerEmail]);
   const sellerQueue=()=>rpc('list_quarantined_captures',[scopedOwner,sellerEmail]);
   assert.equal(await eligible(),false);
   await db.exec('reset role');
   await db.query("insert into marketplace_profiles(id,username) values($1,'separate-primary-owner') on conflict(id) do nothing",[scopedOwner]);
   await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,$2,now()) on conflict(id) do update set email=excluded.email",[scopedOwner,sellerEmail]);
   await assert.rejects(db.query("insert into soldkicks_auction_direct.paid_capture_operators(actor_id) values($1)",[scopedOwner]),/paid_capture_pilot_never_unscoped/);
   await assert.rejects(db.query("insert into soldkicks_auction_direct.paid_capture_operators(actor_id) values($1)",[pilotId]),/paid_capture_pilot_never_unscoped/);
   await assert.rejects(db.query("insert into soldkicks_auction_direct.paid_capture_operators(actor_id,seller_account,operator_email) values($1,$2,$3)",[other,account,sellerEmail]),/paid_capture_operator_exact_seller_scope/);
   await db.query("insert into soldkicks_auction_direct.paid_capture_operators(actor_id,seller_account,operator_email) values($1,$2,$3)",[scopedOwner,account,sellerEmail]);
   await db.exec('set role authenticated');
   await assert.rejects(eligible(),/permission denied/);
   await db.exec('reset role; set role service_role');
   assert.equal(await eligible(),true);
   assert.equal(await rpc('is_pilot_capture_operator',[pilotId,sellerEmail]),false);
   assert.equal(await rpc('is_pilot_capture_operator',[scopedOwner,mail]),false);
   assert.deepEqual(await sellerQueue(),queue);
   assert.equal((await rpc('read_quarantined_capture',[round,scopedOwner,sellerEmail])).state,'pending');
   await db.exec('reset role');
   // Historical foreign seller/account test shape. Only disposable fixture permits this handoff edit.
   await db.query("update soldkicks_auction_direct.terminal_handoffs set seller_id=$2,seller_account='acct_Foreign' where round_id=$1",[round,other]);
   await db.exec('set role service_role');
   assert.deepEqual(await sellerQueue(),[]);
   assert.equal(await rpc('read_quarantined_capture',[round,scopedOwner,sellerEmail]),null);
   assert.equal(await rpc('record_quarantined_refund',[round,scopedOwner,sellerEmail,evidence]),'review');
   assert.equal((await open()).state,'pending'); // enrolled existing owner retains visibility
   await db.exec('reset role');
   await db.query("update soldkicks_auction_direct.terminal_handoffs set seller_id=$2,seller_account=$3 where round_id=$1",[round,pilotId,account]);
   await db.query("update auth.users set email_confirmed_at=null where id=$1",[scopedOwner]);
   await db.exec('set role service_role');
   assert.equal(await eligible(),false);
   await assert.rejects(sellerQueue(),/authorization is required/i);
   await db.exec('reset role');
   await db.query("update auth.users set email_confirmed_at=now(),email=$2 where id=$1",[scopedOwner,otherMail]);
   await db.exec('set role service_role');
   assert.equal(await eligible(),false);
   assert.equal(await rpc('is_pilot_capture_operator',[scopedOwner,otherMail]),false);
   await db.exec('reset role');
   await db.query("update auth.users set email=$2 where id=$1",[scopedOwner,sellerEmail]);
   await db.exec('set role service_role');
   assert.equal(await rpc('record_quarantined_refund',[round,scopedOwner,sellerEmail,evidence]),'recorded');
   assert.equal(await rpc('record_quarantined_refund',[round,scopedOwner,sellerEmail,evidence]),'duplicate');
   await db.exec('reset role');
   await db.query("delete from soldkicks_auction_direct.paid_capture_operators where actor_id=$1",[scopedOwner]);
   await db.exec('set role service_role');
   assert.equal(await eligible(),false);
   await assert.rejects(sellerQueue(),/authorization is required/i);
   console.log('scoped owner verified: merchant and foreign evidence refused, bound email and revocation enforced');
 }
 const record=(e,r=round)=>rpc('record_quarantined_refund',[r,operator,mail,e]);
 for(const patch of [{sellerAccount:'acct_Foreign'},{intentId:'pi_OtherFixture'},{refundCents:1399},{amountRefundedCents:1399},
   {livemode:false},{chargeCaptured:false},{chargeDisputed:true},{status:'pending'},{singleFullRefund:false},
   {currency:'eur'},{refundCents:'1400'},{unexpected:'none'},{chargeId:'pi_FixtureBound'}]){
   assert.equal(await record({...evidence,...patch}),'review');
 }
 assert.equal(await record(evidence,listing),'review');
 assert.equal(await record(evidence),pilotOperator?'duplicate':'recorded');
 assert.equal(await record(evidence),'duplicate');
 assert.equal(await record({...evidence,refundId:'re_OtherFixture'}),'review');
 assert.equal((await open()).state,'refunded');
 assert.deepEqual(await rpc('list_quarantined_captures',[operator,mail]),[]);
 await db.exec('reset role');
 assert.deepEqual((await db.query(`select (select count(*) from public.orders)::int orders,
    (select count(*) from soldkicks_auction_direct.quarantined_refund_records)::int refunds,
    (select count(*) from soldkicks_auction_direct.terminal_releases)::int releases,
    (select count(*) from soldkicks_auction_direct.winner_stock_reservations)::int stock`)).rows[0],{orders:0,refunds:1,releases:0,stock:1});
 console.log('operator evidence tests passed');
 console.log('late moderation persists signed evidence once, remains fenced on retries and after unmoderation');
 await db.close();process.exit(0);
}
 assert.equal(await rpc('consume_verified_terminal',paid),'applied');
 assert.equal(await rpc('consume_verified_terminal',paid),'duplicate');
 assert.equal(await rpc('release_paid_room',[round]),'applied');
 assert.deepEqual((await db.query('select buyer_id,amount_cents,fee_cents,payment_livemode from public.orders')).rows,
  [{buyer_id:buyers[1],amount_cents:1400,fee_cents:98,payment_livemode:true}]);

const paidOrder=(await db.query("select id,shipping,status from public.orders")).rows[0];
assert.deepEqual(paidOrder.shipping,addr);
assert.equal(paidOrder.status,'awaiting_shipment');
await db.exec('set role service_role');
assert.equal((await rpc('buyer_receipt_evidence',[paidOrder.id,buyers[1]])).intentId,'pi_WinnerFixture');
assert.equal(await rpc('buyer_receipt_evidence',[paidOrder.id,buyers[0]]),null);
await db.exec('reset role');
console.log('positive full paid fixture passed');
await db.close();
