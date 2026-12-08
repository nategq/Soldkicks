import test from 'node:test';
import assert from 'node:assert/strict';
import {composeAuctionSandbox} from '../scripts/soldkicks-compose-auction-sandbox.mjs';

const host='19ea7346-52ca-45c4-a575-f898fd04ed5d';
const buyers=['52bb1f3f-4ef0-4a66-b61b-4d6bd25af9f6','deb90c8b-3014-4108-b941-81fa6ed8f476'];
const account='acct_1Ujk8ALgC2nAxcaz';
const room='00000000-0000-4000-8000-000000000010', listing='00000000-0000-4000-8000-000000000020';
const compose=composeAuctionSandbox();
test('canonical test-mode schema installs only under dedicated gate and rehearses a single private winner order',async t=>{
 const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
 const db=new PGlite();t.after(()=>db.close());
 await db.exec('create role anon;create role authenticated;create role service_role;');
 await assert.rejects(db.exec(compose),/Not an approved/);
 await db.exec('rollback');
 await db.exec("set soldkicks.preview_install_scope='uorfkmptxsgwdkezacyc:stripe-test:auction-preview-v1'");
 // An unrelated literal public row stands in for a historical Sandbox order.
 await db.exec("create table public.orders(note text);insert into public.orders values('old order untouched')");
 await db.exec(compose);
 const rpc=async(name,args)=>(await db.query('select public.soldkicks_auction_preview_'+name+'('+
   args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 const attest=(h=host,a=account,b=buyers)=>rpc('assert_scope',[h,a,b]);
 assert.deepEqual(await attest(),{state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'});
 assert.equal(await attest(host,'acct_InvalidForeign'),null);
 assert.equal(await attest(host,account,[buyers[0],buyers[0]]),null);
 await db.exec('alter table soldkicks_auction_preview.orders disable trigger canonical_fence_legacy_order');
 assert.equal(await attest(),null);
 await db.exec('alter table soldkicks_auction_preview.orders enable trigger canonical_fence_legacy_order');
 await db.exec('set role authenticated');
 await assert.rejects(attest(),/permission denied/);
 await db.exec('reset role');
 await assert.rejects(db.exec('delete from soldkicks_auction_preview.scope'),/Immutable/);
 await db.query("insert into soldkicks_auction_preview.live_streams values($1,$2,'preparing',null,null)",[room,host]);
 await db.query(`insert into soldkicks_auction_preview.sneaker_listings
  (id,seller_id,listing_type,status,photo_urls,price_cents,brand,model_name,us_size,size_system)
  values($1,$2,'live_auction','queued',array['shoe.webp'],500,'Fixture','Auction sneaker',10,'US')`,[listing,host]);
 const hostOp=(operation,round=null,item=null,amount=null)=>rpc('pilot_host',[room,host,host,account,operation,round,item,amount]);
 assert.equal((await hostOp('open_broadcast')).state,'live');
 const {roundId:round}=await hostOp('prepare',null,listing,1300);
 const addr={name:'Synthetic Buyer',address:{line1:'1 Fixture Lane',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
 const view=actor=>rpc('read_actor_view',[room,actor,host,account]);
 const lease=[];
 for(const [i,buyer] of buyers.entries()){
   const customer='cus_Fixture'+i,session='cs_test_Fixture'+i,method='pm_Fixture'+i;
   const setup=await rpc('reserve_buyer_setup',[room,round,buyer,account,customer,'soldkicks-direct-auction-card-v1']);
   assert.equal(await rpc('bind_buyer_setup',[room,round,buyer,account,setup.consentId,'cs_live_Forbidden']),false);
   assert.equal(await rpc('bind_buyer_setup',[room,round,buyer,account,setup.consentId,session]),true);
   assert.equal(await rpc('mark_buyer_setup_ready',[room,round,buyer,account,setup.consentId,session,'seti_Fixture'+i,method]),true);
   assert.equal((await view(buyer)).readyToBid,false);
   assert.equal(await rpc('save_actor_shipping',[room,round,buyer,host,account,addr]),true);
   assert.equal((await view(buyer)).readyToBid,true);
   assert.equal((await view(host)).readyCount,i+1);
   lease.push({buyer,consent:setup.consentId,customer,method});
 }
 const published=await hostOp('start',round);
 assert.equal(published.state,'open');
 for(const [i,{buyer,consent,customer,method}] of lease.entries()){
   const proof=await rpc('read_buyer_consent',[round,buyer,account]);
   assert.equal(proof.consentId,consent);
   const attempt=await rpc('reserve_entry',[round,buyer,consent,account,customer,method]);
   assert.equal(attempt.outcome,'reserved');
   const values=[round,buyer,attempt.attemptKey,account,customer,method,'pi_EntryFixture'+i,
    'canceled','usd',1000,1000,0];
   assert.equal((await rpc('record_released_entry',[...values,true,new Date().toISOString()])).outcome,'invalid_proof');
   assert.equal((await rpc('record_released_entry',[...values,false,new Date().toISOString()])).outcome,'released');
   const bid='00000000-0000-4000-8000-00000000000'+(i+1);
   assert.equal((await rpc('write_verified_bid',[round,buyer,bid,1300+i*100])).outcome,'accepted');
 }
 assert.equal((await rpc('acquire_mapped_round',[room,round])).outcome,'not_due');
 // Discardable fixture only: advance time without waiting five minutes.
 await db.exec('alter table soldkicks_auction_preview.due_rounds disable trigger soldkicks_direct_due_round_fence');
 await db.query("update soldkicks_auction_preview.due_rounds set closes_at=clock_timestamp() where round_id=$1",[round]);
 await db.exec('alter table soldkicks_auction_preview.due_rounds enable trigger soldkicks_direct_due_round_fence');
 const claim=await rpc('acquire_mapped_round',[room,round]);
 assert.equal(claim.outcome,'claimed');
 const winner=await rpc('read_exact_claim',[round,claim.claimKey]);
 assert.equal(winner.buyerId,buyers[1]);assert.equal(winner.amountCents,1400);assert.equal(winner.feeCents,98);
 assert.equal(await rpc('reserve_provider_lane',[round,claim.claimKey,'create','soldkicks-auction-v1-create-'+'a'.repeat(64),null]),true);
 assert.equal(await rpc('bind_provider_intent',[round,claim.claimKey,'pi_WinnerFixture']),true);
 const paid=[round,claim.claimKey,'evt_FixtureSignedWin','pi_WinnerFixture','paid_order'];
 assert.equal(await rpc('consume_verified_terminal',paid),'applied');
 assert.equal(await rpc('consume_verified_terminal',paid),'duplicate');
 assert.equal(await rpc('release_paid_room',[round]),'applied');
 assert.deepEqual((await db.query('select buyer_id,amount_cents,fee_cents,payment_livemode from soldkicks_auction_preview.orders')).rows,
  [{buyer_id:buyers[1],amount_cents:1400,fee_cents:98,payment_livemode:false}]);
 assert.deepEqual((await db.query('select * from public.orders')).rows,[{note:'old order untouched'}]);
 assert.equal((await view(buyers[1])).state,'paid');
 await db.exec('set role service_role');
 const receipt=await rpc('read_buyer_receipt_order',[room,round,buyers[1]]);
 assert.ok(receipt);
 assert.equal(await rpc('read_buyer_receipt_order',[room,round,buyers[0]]),null);
 assert.equal(await rpc('read_buyer_receipt_order',[room,round,host]),null);
 assert.equal((await rpc('buyer_receipt_evidence',[receipt,buyers[1]])).intentId,'pi_WinnerFixture');
 await assert.rejects(db.query('select shipping from soldkicks_auction_preview.orders'),/permission denied/);
 await db.exec('reset role');
});
