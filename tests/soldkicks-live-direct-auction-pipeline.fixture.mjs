import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {placeCanonicalAuctionBid,processMappedAuctionTick} from '../src/lib/soldkicks-live-direct-auction-pipeline.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const roomId=id(1),listing=id(2),roundId=id(3),seller=id(4),first=id(5),second=id(6),other=id(7);
const account='acct_TestSeller';
const fixture=name=>readFile(new URL(name,import.meta.url),'utf8');
const release=name=>fixture('../supabase/release-candidates/soldkicks-live-direct-auction-'+name+'.sql');
const names={
  read_exact_room_round:['p_room','p_round'],
  read_bid_retry:['p_room','p_round','p_buyer','p_bid'],
  reserve_entry:['p_round','p_buyer','p_consent','p_seller_account','p_customer','p_method'],
  record_released_entry:['p_round','p_buyer','p_attempt','p_seller_account','p_customer','p_method',
    'p_intent','p_status','p_currency','p_authorized','p_released','p_captured','p_live','p_checked_at'],
  write_verified_bid:['p_round','p_buyer','p_bid','p_amount'],
  acquire_mapped_round:['p_room','p_round'],
  read_exact_claim:['p_round','p_claim'],
};

test('canonical two-buyer bids feed the exact timer winner with one fenced payment',async t=>{
  const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
  const db=new PGlite(); t.after(()=>db.close());
  await db.exec(await fixture('./due-round-739ccdf-schema-fixture.sql'));
  await db.exec(`create table public.live_streams(id uuid primary key,seller_id uuid,status text,pinned_listing_id uuid);
    create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text,status text,is_official boolean,is_dropship boolean);`);
  await db.exec(await release('due-round'));await db.exec(await release('writer'));await db.exec(await release('pipeline'));
  await db.query("insert into live_streams values ($1,$2,'live',$3)",[roomId,seller,listing]);
  await db.query("insert into sneaker_listings values ($1,$2,'live_auction','active',false,false)",[listing,seller]);
  await db.query(`insert into soldkicks_auction_direct.due_rounds
   (room_id,round_id,listing_id,seller_id,seller_account,opening_cents,increment_cents,opened_at,closes_at)
   values ($1,$2,$3,$4,$5,1000,100,clock_timestamp()-interval '1 second',clock_timestamp()+interval '3 seconds')
   returning closes_at`,[roomId,roundId,listing,seller,account]);
  const serviceRpc=async(name,args)=>{
    const params=names[name.replace(/^soldkicks_auction_/,'')];
    assert.ok(params&&params.length===Object.keys(args).length&&name.startsWith('soldkicks_auction_'));
    return (await db.query('select public.'+name+'('+params.map((_,i)=>'$'+(i+1)).join(',')+') as value',
      params.map(p=>args[p]))).rows[0].value;
  };
  // Hold confirmations and Stripe winning payments are simulated; the production
  // SQL reader/writer, timer, freeze and exact card binding below are real.
  const holds=[];
  const consent={ [first]:{consentId:id(21),customerId:'cus_FirstBuyer',paymentMethodId:'pm_FirstBuyer'},
    [second]:{consentId:id(22),customerId:'cus_SecondBuyer',paymentMethodId:'pm_SecondBuyer'} };
  const bid=(buyerId,n,amountCents,proof='exact')=>placeCanonicalAuctionBid({roomId,roundId,bidId:id(n),amountCents},{
    serviceRpc,loadVerifiedViewer:async()=>({id:buyerId,emailVerified:true}),
    loadBuyerConsent:async query=>({...query,...consent[buyerId],acceptedPaymentTerms:true}),
    holdProvider:{authorizeAndRelease:async h=>{
      holds.push(h);
      assert.ok(h.idempotencyKey.startsWith('sk-entry-v1-'));
      return {authenticatedProvider:true,sellerAccount:proof==='exact'?h.sellerAccount:'acct_WrongSeller',
        idempotencyKey:h.idempotencyKey,customerId:h.customerId,paymentMethodId:h.paymentMethodId,
        intentId:'pi_Entry'+h.customerId.replace('cus_',''),liveMode:true,captureMethod:'manual',
        status:'canceled',currency:'usd',authorizedCents:1000,releasedCents:1000,
        capturedCents:0,capturableCents:0,checkedAt:new Date().toISOString()};
    }}
  });
  let intent; const mutations=[]; const attempts=new Map();
  const deps={serviceRpc,settlementStore:{
    openProviderAttempt:async(c,lane,key)=>{
      const k=c.roundId+':'+lane;
      if(attempts.has(k))return attempts.get(k)===key;
      attempts.set(k,key);return true;
    },
    bindIntent:async(c,providerId)=>{
      return (await db.query("update soldkicks_auction_direct.claims set stripe_intent=$3,state='charging' where round_id=$1 and claim_key=$2 and stripe_intent is null returning 1",
        [c.roundId,c.claimKey,providerId])).rows.length===1;
    }
  },provider:{
    createIntent:async(p,o)=>{
      mutations.push('create');assert.equal(o.stripeAccount,account);
      assert.equal(p.customer,consent[second].customerId);assert.equal(p.payment_method,consent[second].paymentMethodId);
      assert.equal(p.amount,1600);assert.equal(p.application_fee_amount,112);assert.equal(p.confirm,false);
      intent={...p,id:'pi_OneWinner',livemode:true,status:'requires_confirmation',amount_capturable:0,amount_received:0};
      return {stripeAccount:account,intent};
    },
    retrieveIntent:async(i,o)=>{assert.equal(i,intent.id);assert.equal(o.stripeAccount,account);return {stripeAccount:account,intent};},
    confirmIntent:async(i,p,o)=>{
      mutations.push('confirm');assert.equal(i,intent.id);assert.equal(o.stripeAccount,account);assert.equal(p.off_session,true);
      intent={...intent,status:'succeeded',amount_received:intent.amount};
      return {stripeAccount:account,intent};
    },
  }};
  assert.equal((await processMappedAuctionTick({roomId,roundId},deps)).state,'not_due');
  assert.equal((await bid(first,101,999)).state,'not_a_raise');assert.equal(holds.length,0);
  let out=await bid(first,101,1000,'wrong-account');
  assert.equal(out.state,'verification_pending');
  const firstAttempt=holds[0].idempotencyKey;
  assert.equal((await bid(first,101,1000)).state,'accepted');
  assert.equal(holds[1].idempotencyKey,firstAttempt);
  assert.equal((await bid(second,102,1050)).state,'not_a_raise');
  assert.equal((await bid(second,102,1200)).state,'accepted');
  assert.equal((await bid(first,103,1400)).state,'accepted');
  assert.equal((await bid(second,104,1600)).state,'accepted');
  assert.deepEqual(holds.map(h=>h.buyerId),[first,first,second]);
  assert.equal((await bid(first,101,1000)).state,'accepted');
  assert.equal((await bid(first,101,1500)).state,'conflict');
  assert.deepEqual((await db.query('select authorized_cents,released_cents,captured_cents from soldkicks_auction_direct.entry_evidence')).rows,
    [{authorized_cents:1000,released_cents:1000,captured_cents:0},{authorized_cents:1000,released_cents:1000,captured_cents:0}]);
  // Use the SQL clock to observe expiry; the simulated host clock is not authority.
  const dbDue=async()=>(await db.query('select clock_timestamp()>=closes_at as due from soldkicks_auction_direct.due_rounds where round_id=$1',[roundId])).rows[0].due;
  for(let i=0;i<100&&!await dbDue();i++)await sleep(50);
  assert.equal(await dbDue(),true);
  assert.equal((await processMappedAuctionTick({roomId,roundId:other},deps)).state,'unavailable');
  // Unpin after the handler observes its prior time/room snapshot. The persisted
  // acquisition must reject that stale snapshot before any winner provider call.
  const raced={...deps,serviceRpc:async(name,args)=>{
    if(name==='soldkicks_auction_acquire_mapped_round'){
      await db.query('update live_streams set pinned_listing_id=null where id=$1',[roomId]);
    }
    return serviceRpc(name,args);
  }};
  assert.equal((await processMappedAuctionTick({roomId,roundId},raced)).state,'unavailable');
  assert.deepEqual(mutations,[]);
  await db.query('update live_streams set pinned_listing_id=$2 where id=$1',[roomId,listing]);
  assert.equal((await processMappedAuctionTick({roomId,roundId},deps)).state,'await_signed_terminal');
  assert.equal((await processMappedAuctionTick({roomId,roundId},deps)).state,'await_signed_terminal');
  assert.deepEqual(mutations,['create','confirm']);
  assert.deepEqual((await db.query('select state,buyer_id,bid_id,amount_cents,fee_cents from soldkicks_auction_direct.claims')).rows,
    [{state:'charging',buyer_id:second,bid_id:id(104),amount_cents:1600,fee_cents:112}]);
  assert.equal((await bid(second,106,1700)).state,'unavailable');
  assert.equal((await bid(first,101,1000)).state,'accepted');
  assert.equal((await db.query('select status from live_streams')).rows[0].status,'live');
  await db.exec('set role authenticated');
  await assert.rejects(serviceRpc('soldkicks_auction_read_exact_room_round',{p_room:roomId,p_round:roundId}),/permission denied/);
  await assert.rejects(serviceRpc('soldkicks_auction_read_bid_retry',{p_room:roomId,p_round:roundId,p_buyer:first,p_bid:id(101)}),/permission denied/);
});
