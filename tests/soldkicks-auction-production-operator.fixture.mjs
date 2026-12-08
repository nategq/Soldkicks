// Synthetic fixture using reconstructed constraints and selected legacy triggers. No production data or connection.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
const moderatorDefinition="(p_actor uuid,p_admin_email text)\nreturns void language plpgsql security definer set search_path='' as $$\nbegin\n  if p_actor is null or nullif(btrim(p_admin_email),'') is null or not exists(\n    select 1 from auth.users u where u.id=p_actor\n      and lower(u.email)=lower(btrim(p_admin_email))\n      and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null\n  ) then raise exception 'Administrator authorization is required'; end if;\nend $$;\n\n";
const db=new PGlite();
await db.exec(fs.readFileSync(new URL('./fixtures/soldkicks-auction-production/baseline.sql',import.meta.url),'utf8'));
await db.exec(fs.readFileSync(new URL('./fixtures/soldkicks-auction-production/production-triggers.sql',import.meta.url),'utf8'));
await db.exec(`insert into marketplace_profiles(id,username) values('00000000-0000-4000-8000-000000000008','fixture-host');
insert into soldkicks_live_direct_seller_pilot(profile_id,consent_version,consent_at,stripe_account_id)
values('00000000-0000-4000-8000-000000000008','soldkicks-live-direct-onboarding-v1',now(),'acct_1Uk6uMQ6vSdwFPCm');
set soldkicks.auction_claims_install_scope='aloahvgxogdhyflipppr:canonical-claims-only-v1';`);
await db.exec(`create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
create function public.require_marketplace_moderator${moderatorDefinition}`);
const order=['claims-bootstrap','due-round','writer','pipeline','durable-settlement','order-handoff','stock-gate','legacy-fence',
  'pilot-host','buyer-setup','buyer-shipping','terminal-entry','terminal-release','scheduler','actor-projection','paid-moderation-quarantine','quarantined-refund-record'];
for(const n of order){try{await db.exec(fs.readFileSync(new URL('../supabase/release-candidates/soldkicks-live-direct-auction-'+n+'.sql',import.meta.url),'utf8'));console.log('ok',n)}catch(e){console.error('fail',n,e.message,e.detail,e.where);process.exit(1)}}
console.log(await db.query(`select
 (select count(*) from pg_tables where schemaname='soldkicks_auction_direct') tables,
 (select count(*) from pg_tables where schemaname='soldkicks_auction_direct' and rowsecurity) rls,
 (select count(*) from pg_proc where proname like 'soldkicks_auction_%' and has_function_privilege('authenticated',oid,'EXECUTE')) auth_fn,
 (select count(*) from pg_proc where proname like 'soldkicks_auction_%' and has_function_privilege('anon',oid,'EXECUTE')) anon_fn`));

const host='00000000-0000-4000-8000-000000000008',buyers=['00000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000010'];
const account='acct_1Uk6uMQ6vSdwFPCm',room='00000000-0000-4000-8000-000000000011',listing='00000000-0000-4000-8000-000000000020';
await db.query("insert into marketplace_profiles(id,username) values($1,'fixture-a'),($2,'fixture-b')",buyers);
const rpc=async(name,args)=>(await db.query('select public.soldkicks_auction_'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 await db.query("insert into public.live_streams(id,seller_id,status,title) values($1,$2,'preparing','Synthetic fixture')",[room,host]);
 await db.query(`insert into public.sneaker_listings
  (id,seller_id,listing_type,status,photo_urls,price_cents,brand,model_name,us_size,size_system)
  values($1,$2,'live_auction','queued',array['shoe.webp'],500,'Fixture','Auction sneaker',10,'US')`,[listing,host]);
 const hostOp=(operation,round=null,item=null,amount=null)=>rpc('pilot_host',[operation,host,account,room,round,item,amount,...(operation==='open_broadcast'?buyers:[])]);
 assert.equal((await hostOp('open_broadcast')).state,'live');
 const {roundId:round}=await hostOp('prepare',null,listing,1300);
 const addr={name:'Synthetic Buyer',address:{line1:'1 Fixture Lane',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
 const view=actor=>rpc('read_actor_view',[room,actor,host,account]);
 const lease=[];
 for(const [i,buyer] of buyers.entries()){
   const customer='cus_Fixture'+i,session='cs_live_Fixture'+i,method='pm_Fixture'+i;
   const setup=await rpc('reserve_buyer_setup',[room,round,buyer,customer,'soldkicks-direct-auction-card-v1']);
   assert.equal(await rpc('bind_buyer_setup',[room,round,buyer,setup.consentId,'cs_test_Forbidden']),false);
   assert.equal(await rpc('bind_buyer_setup',[room,round,buyer,setup.consentId,session]),true);
   assert.equal(await rpc('mark_buyer_setup_ready',[room,round,buyer,setup.consentId,session,'seti_Fixture'+i,method]),true);
   assert.equal((await view(buyer)).readyToBid,false);
   assert.equal(await rpc('save_actor_shipping',[room,round,buyer,host,account,addr]),true);
   assert.equal((await view(buyer)).readyToBid,true);
   assert.equal((await view(host)).readyCount,i+1);
   lease.push({buyer,consent:setup.consentId,customer,method});
 }
 const published=await hostOp('start',round);
 assert.equal(published.state,'open');
 for(const [i,{buyer,consent,customer,method}] of lease.entries()){
   const attempt=await rpc('reserve_entry',[round,buyer,consent,account,customer,method]);
   assert.equal(attempt.outcome,'reserved');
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
 await assert.rejects(rpc('list_quarantined_captures',[operator,mail]),/Administrator authorization/);
 await db.exec('reset role');
 await db.query("insert into soldkicks_auction_direct.paid_capture_operators(actor_id) values($1)",[operator]);
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  await assert.rejects(rpc('list_quarantined_captures',[operator,mail]),/permission denied/);
  await db.exec('reset role');
 }
 await db.exec('set role service_role');
 await assert.rejects(rpc('list_quarantined_captures',[other,otherMail]),/Administrator authorization/);
 await assert.rejects(rpc('list_quarantined_captures',[operator,otherMail]),/Administrator authorization/);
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
 const record=(e,r=round)=>rpc('record_quarantined_refund',[r,operator,mail,e]);
 for(const patch of [{sellerAccount:'acct_Foreign'},{intentId:'pi_OtherFixture'},{refundCents:1399},{amountRefundedCents:1399},
   {livemode:false},{chargeCaptured:false},{chargeDisputed:true},{status:'pending'},{singleFullRefund:false},
   {currency:'eur'},{refundCents:'1400'},{unexpected:'none'},{chargeId:'pi_FixtureBound'}]){
   assert.equal(await record({...evidence,...patch}),'review');
 }
 assert.equal(await record(evidence,listing),'review');
 assert.equal(await record(evidence),'recorded');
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
