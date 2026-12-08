import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [round,noBid,canceled,buyer1,buyer2,seller,consent1,consent2,room,listing]=
 [1,2,3,4,5,6,7,8,9,10].map(uid);
const run=x=>readFile(new URL(x,import.meta.url),'utf8');

test('service-only timer acquisition freezes the exact high bidder without early claim or fallback',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(await run('./due-round-739ccdf-schema-fixture.sql'));
 await db.exec(await run('../supabase/release-candidates/soldkicks-live-direct-auction-due-round.sql'));
 await db.query(`insert into soldkicks_auction_direct.due_rounds
  values ($1,$2,$3,$4,'acct_synthetic',clock_timestamp()-interval '30 seconds',clock_timestamp()+interval '2 seconds','open'),
  ($5,$7,$8,$4,'acct_synthetic',clock_timestamp()-interval '30 seconds',clock_timestamp()-interval '10 seconds','open'),
  ($6,$9,$10,$4,'acct_synthetic',clock_timestamp()-interval '30 seconds',clock_timestamp()-interval '10 seconds','canceled')`,
 [round,room,listing,seller,noBid,canceled,uid(12),uid(13),uid(14),uid(15)]);
 const acquire=async(id=round)=>(await db.query('select public.soldkicks_auction_acquire_due_round($1) as result',[id])).rows[0].result;
 const due=async(limit=15)=>(await db.query('select * from public.soldkicks_auction_list_due_rounds($1)',[limit])).rows;
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  await assert.rejects(()=>acquire(),/permission denied/);
  await assert.rejects(()=>due(),/permission denied/);
  await db.exec('reset role');
 }
 const entry=(buyer,consent,intent,account='acct_synthetic',release=1000)=>db.query(
  `insert into soldkicks_auction_direct.entry_evidence values
   ($1,$2,$3,$4,$5,'usd',1000,$6,0,true,clock_timestamp())`,[round,buyer,consent,account,intent,release]);
 const bid=(bidId,buyer,consent,amount)=>db.query(`insert into soldkicks_auction_direct.accepted_bids
  (bid_id,round_id,buyer_id,consent_id,amount_cents) values($1,$2,$3,$4,$5)`,[bidId,round,buyer,consent,amount]);
 await assert.rejects(()=>entry(buyer1,consent1,'pi_pretest','acct_foreign'),/out of scope/);
 await assert.rejects(()=>entry(buyer1,consent1,'pi_pretest','acct_synthetic',0),/check constraint/);
 await assert.rejects(()=>bid(uid(21),buyer1,consent1,1100),/foreign key/);
 await entry(buyer1,consent1,'pi_syntheticBuyerOne');
 await entry(buyer2,consent2,'pi_syntheticBuyerTwo');
 await bid(uid(21),buyer1,consent1,1100);
 await bid(uid(22),buyer2,consent2,1300);
 await bid(uid(23),buyer1,consent1,1600);
 await assert.rejects(()=>bid(uid(24),buyer2,consent2,1550),/no longer raises/);
 await assert.rejects(()=>db.exec('update soldkicks_auction_direct.accepted_bids set amount_cents=1700'),/immutable/);
 await assert.rejects(()=>db.exec("update soldkicks_auction_direct.due_rounds set closes_at=closes_at+interval '1 minute'"),/cannot change/);
 await db.exec('set role service_role');
 assert.deepEqual(await due(100),[]);
 assert.deepEqual(await due(),[{round_id:noBid}]);
 assert.deepEqual(await acquire(),{outcome:'not_due'});
 assert.deepEqual(await acquire(noBid),{outcome:'no_bid'});
 assert.deepEqual(await acquire(noBid),{outcome:'no_bid'});
 assert.deepEqual(await acquire(canceled),{outcome:'unavailable'});
 await new Promise(resolve=>setTimeout(resolve,2100));
 assert.deepEqual(await due(),[{round_id:round}]);
 const first=await acquire(),duplicate=await acquire();
 assert.equal(first.outcome,'claimed');
 assert.deepEqual(duplicate,{...first,outcome:'existing_claim',state:'reserved'});
 assert.deepEqual(await due(),[]);
 await db.exec('reset role');
 await assert.rejects(()=>bid(uid(25),buyer2,consent2,1800),/does not accept/);
 const {rows}=await db.query('select bid_id,buyer_id,consent_id,seller_account,amount_cents,fee_cents from soldkicks_auction_direct.claims');
 assert.deepEqual(rows,[{bid_id:uid(23),buyer_id:buyer1,consent_id:consent1,seller_account:'acct_synthetic',amount_cents:1600,fee_cents:112}]);
});
