import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import Stripe from 'stripe';
import {reconcileAuctionTerminal} from '../src/lib/soldkicks-live-direct-auction-timer-worker.mjs';
import {buildAuctionSettlementStore} from '../src/lib/soldkicks-live-direct-auction-settlement-store.mjs';
import {placeCanonicalAuctionBid,processMappedAuctionTick} from '../src/lib/soldkicks-live-direct-auction-pipeline.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const roomId=id(1),listing=id(2),roundId=id(3),seller=id(4),first=id(5),second=id(6),other=id(7);
const account='acct_TestSeller';
const fixture=name=>readFile(new URL(name,import.meta.url),'utf8');
const release=name=>fixture('../supabase/release-candidates/soldkicks-live-direct-auction-'+name+'.sql');
const names={
  read_exact_room_round:['p_room','p_round'],
  read_bid_retry:['p_room','p_round','p_buyer','p_bid'],
  write_verified_bid:['p_round','p_buyer','p_bid','p_amount'],
  acquire_mapped_round:['p_room','p_round'],
  read_exact_claim:['p_round','p_claim'],
  reserve_provider_lane:['p_round','p_claim','p_lane','p_key','p_intent'],
  bind_provider_intent:['p_round','p_claim','p_intent'],
  queue_verified_terminal:['p_round','p_claim','p_event','p_intent','p_action'],
};

test('two-buyer timer retries after lost Stripe responses, then verified replay queues one outcome',async t=>{
  const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
  const db=new PGlite(); t.after(()=>db.close());
  await db.exec(await fixture('./due-round-739ccdf-schema-fixture.sql'));
  await db.exec(`create table public.live_streams(id uuid primary key,seller_id uuid,status text,pinned_listing_id uuid);
    create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text,status text,is_official boolean,is_dropship boolean);`);
  await db.exec(await release('due-round'));await db.exec(await release('writer'));await db.exec(await release('pipeline'));
  await db.exec(await release('durable-settlement'));await db.exec(await release('entry-hold-recovery'));
  // Minimal setup-consent/shipping/admission surface so the real setup-only
  // candidate applies; the full admission helpers are covered by the
  // production-operator fixture. Shipping proof is a real row lookup here.
  await db.exec(`create table soldkicks_auction_direct.host_preparations(
      round_id uuid primary key,room_id uuid,listing_id uuid,seller_id uuid,seller_account text,
      buyer_a uuid,buyer_b uuid,state text);
    create table soldkicks_auction_direct.buyer_setup_consent(
      round_id uuid,room_id uuid,buyer_id uuid,account_id text,consent_id uuid unique,
      customer_id text,payment_method_id text,state text,verified_at timestamptz,
      primary key(round_id,buyer_id));
    create table soldkicks_auction_direct.buyer_shipping_evidence(
      round_id uuid,room_id uuid,buyer_id uuid,consent_id uuid,primary key(round_id,buyer_id));
    create function soldkicks_auction_direct.lock_pilot_admission(uuid,text) returns boolean
      language sql as $$select true$$;
    create function soldkicks_auction_direct.pilot_confirmed_actor(uuid) returns boolean
      language sql as $$select true$$;
    create function soldkicks_auction_direct.pilot_roster_member(uuid,uuid,text,uuid,uuid,uuid)
      returns boolean language sql as $$select $6 in ($4,$5)$$;
    create function public.soldkicks_auction_has_buyer_shipping(uuid,uuid,uuid,uuid)
      returns boolean language sql as $$select exists(select 1 from
        soldkicks_auction_direct.buyer_shipping_evidence s
        where s.room_id=$1 and s.round_id=$2 and s.buyer_id=$3 and s.consent_id=$4)$$;`);
  await db.exec(await release('setup-only-bidding'));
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
  // Stripe winning payments are simulated; the production SQL reader/writer,
  // timer, freeze and exact card binding below are real. Bidding is
  // setup-only: no hold provider is supplied at all.
  const consent={ [first]:{consentId:id(21),customerId:'cus_FirstBuyer',paymentMethodId:'pm_FirstBuyer'},
    [second]:{consentId:id(22),customerId:'cus_SecondBuyer',paymentMethodId:'pm_SecondBuyer'} };
  await db.query(`insert into soldkicks_auction_direct.host_preparations
    values($1,$2,$3,$4,$5,$6,$7,'published')`,[roundId,roomId,listing,seller,account,first,second]);
  for(const buyerId of [first,second]){
    await db.query(`insert into soldkicks_auction_direct.buyer_setup_consent
      values($1,$2,$3,$4,$5,$6,$7,'ready',clock_timestamp()-interval '1 minute')`,
      [roundId,roomId,buyerId,account,consent[buyerId].consentId,consent[buyerId].customerId,consent[buyerId].paymentMethodId]);
    await db.query(`insert into soldkicks_auction_direct.buyer_shipping_evidence values($1,$2,$3,$4)`,
      [roundId,roomId,buyerId,consent[buyerId].consentId]);
  }
  const bid=(buyerId,n,amountCents)=>placeCanonicalAuctionBid({roomId,roundId,bidId:id(n),amountCents},{
    serviceRpc,loadVerifiedViewer:async()=>({id:buyerId,emailVerified:true}),
    loadBuyerConsent:async query=>({...query,...consent[buyerId],acceptedPaymentTerms:true}),
  });
  const settlementStore=buildAuctionSettlementStore(serviceRpc);
  let intent;
  const mutations=[], keys=new Map(), requests=[];
  const deps={serviceRpc,settlementStore,provider:{
    createIntent:async(p,o)=>{
      requests.push(['create',o.idempotencyKey]);assert.equal(o.stripeAccount,account);
      assert.equal(p.customer,consent[second].customerId);assert.equal(p.payment_method,consent[second].paymentMethodId);
      assert.equal(p.amount,1600);assert.equal(p.application_fee_amount,112);assert.equal(p.confirm,false);
      if(!keys.has(o.idempotencyKey)){
        mutations.push('create');keys.set(o.idempotencyKey,true);
        intent={...p,id:'pi_OneWinner',livemode:true,status:'requires_confirmation',amount_capturable:0,amount_received:0};
        throw Error('Stripe created intent but response was lost');
      }
      return {stripeAccount:account,intent};
    },
    retrieveIntent:async(i,o)=>{assert.equal(i,intent.id);assert.equal(o.stripeAccount,account);return {stripeAccount:account,intent};},
    confirmIntent:async(i,p,o)=>{
      requests.push(['confirm',o.idempotencyKey]);assert.equal(i,intent.id);assert.equal(o.stripeAccount,account);assert.equal(p.off_session,true);
      if(!keys.has(o.idempotencyKey)){
        mutations.push('confirm');keys.set(o.idempotencyKey,true);
        intent={...intent,status:'succeeded',amount_received:intent.amount,latest_charge:'ch_OneWinner'};
        throw Error('Stripe captured payment but response was lost');
      }
      return {stripeAccount:account,intent};
    },
  }};
  assert.equal((await processMappedAuctionTick({roomId,roundId},deps)).state,'not_due');
  assert.equal((await bid(first,101,999)).state,'not_a_raise');
  // Consent + saved card + shipping alone accept the bid; no entry attempt
  // or hold evidence is created for any bidder, winner or not.
  assert.equal((await bid(first,101,1000)).state,'accepted');
  assert.equal((await bid(second,102,1050)).state,'not_a_raise');
  assert.equal((await bid(second,102,1200)).state,'accepted');
  assert.equal((await bid(first,103,1400)).state,'accepted');
  assert.equal((await bid(second,104,1600)).state,'accepted');
  assert.equal((await bid(first,101,1000)).state,'accepted');
  assert.equal((await bid(first,101,1500)).state,'conflict');
  assert.equal((await db.query('select count(*)::int as n from soldkicks_auction_direct.entry_attempts')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int as n from soldkicks_auction_direct.entry_evidence')).rows[0].n,0);
  // Reserve creation is closed by the setup-only candidate.
  assert.deepEqual((await db.query(
    'select public.soldkicks_auction_reserve_entry($1,$2,$3,$4,$5,$6) as v',
    [roundId,first,consent[first].consentId,account,consent[first].customerId,consent[first].paymentMethodId])).rows[0].v,
    {outcome:'unavailable'});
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
  const timer=()=>processMappedAuctionTick({roomId,roundId},deps);
  assert.equal((await timer()).state,'provider_or_store_pending');
  const attempts=await Promise.all([timer(),timer(),timer()]);
  assert.ok(attempts.every(x=>['await_signed_terminal','provider_or_store_pending','review'].includes(x.state)));
  assert.equal((await timer()).state,'await_signed_terminal');
  assert.deepEqual(mutations,['create','confirm']);
  const distinct=lane=>new Set(requests.filter(x=>x[0]===lane).map(x=>x[1]));
  assert.equal(distinct('create').size,1);assert.equal(distinct('confirm').size,1);
  assert.notEqual(distinct('create').values().next().value,distinct('confirm').values().next().value);
  const dbAttempts=(await db.query('select lane,idempotency_key from soldkicks_auction_direct.provider_attempts order by lane')).rows;
  assert.deepEqual(dbAttempts.map(r=>r.lane),['confirm','create']);
  assert.equal(dbAttempts[0].idempotency_key,distinct('confirm').values().next().value);
  assert.equal(dbAttempts[1].idempotency_key,distinct('create').values().next().value);
  assert.equal((await db.query('select count(*)::int as n from soldkicks_auction_direct.terminal_handoffs')).rows[0].n,0);
  // Actual Stripe SDK signature verification over wholly synthetic transport and provider readback.
  const stripe=new Stripe('sk_test_FixtureOnly');
  const secret=['whsec','FixtureOnlySyntheticPipelineSecret'].join('_');
  const signed=(id,key=secret)=>{
    const payload=JSON.stringify({id,account,livemode:true,type:'payment_intent.succeeded',
      data:{object:{id:intent.id,metadata:intent.metadata}}});
    return {payload,signature:stripe.webhooks.generateTestHeaderString({payload,secret:key})};
  };
  const verifySignedEvent=async raw=>{
    const evt=stripe.webhooks.constructEvent(raw.payload,raw.signature,secret);
    if(evt.account!==account||evt.livemode!==true||evt.data.object.id!==intent.id)return null;
    return {eventId:evt.id,type:evt.type,roundId:evt.data.object.metadata.soldkicks_auction_round,
      claimKey:evt.data.object.metadata.soldkicks_auction_claim,
      provider:{stripeAccount:account,intent},charge:{id:'ch_OneWinner',payment_intent:intent.id,livemode:true,
        currency:'usd',captured:true,paid:true,status:'succeeded',amount_captured:1600}};
  };
  const settle=raw=>reconcileAuctionTerminal(raw,{store:settlementStore,verifySignedEvent});
  assert.notEqual((await settle(signed('evt_Garbage','otherfixturesecret'))).state,'applied');
  const event=signed('evt_OnePayment');
  const settled=await Promise.all([settle(event),settle(event),settle(signed('evt_ReplayNewId'))]);
  assert.deepEqual(settled.map(x=>x.state).sort(),['applied','duplicate','duplicate']);
  const claim=await settlementStore.readFrozenClaim(roundId,intent.metadata.soldkicks_auction_claim);
  assert.equal(await settlementStore.commitVerifiedTerminal({claim,eventId:'evt_ConflictingCancel',
    intentId:intent.id,action:'zero_capture_relist'}),'review');
  assert.deepEqual((await db.query('select action,buyer_id,amount_cents,fee_cents from soldkicks_auction_direct.terminal_handoffs')).rows,
    [{action:'paid_order',buyer_id:second,amount_cents:1600,fee_cents:112}]);
  assert.equal((await db.query('select count(*)::int as n from soldkicks_auction_direct.terminal_events')).rows[0].n,2);
  assert.equal(await settlementStore.bindIntent(claim,'pi_WrongIntent'),false);
  assert.equal(await settlementStore.openProviderAttempt(claim,'confirm',dbAttempts[0].idempotency_key),false);
  assert.deepEqual((await db.query('select state,buyer_id,bid_id,amount_cents,fee_cents from soldkicks_auction_direct.claims')).rows,
    [{state:'charging',buyer_id:second,bid_id:id(104),amount_cents:1600,fee_cents:112}]);
  assert.equal((await bid(second,106,1700)).state,'unavailable');
  assert.equal((await bid(first,101,1000)).state,'accepted');
  assert.equal((await db.query('select status from live_streams')).rows[0].status,'live');
  await db.exec('set role authenticated');
  await assert.rejects(serviceRpc('soldkicks_auction_read_exact_room_round',{p_room:roomId,p_round:roundId}),/permission denied/);
  await assert.rejects(serviceRpc('soldkicks_auction_read_bid_retry',{p_room:roomId,p_round:roundId,p_buyer:first,p_bid:id(101)}),/permission denied/);
});
