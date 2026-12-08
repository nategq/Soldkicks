import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {processDueAuctionRound} from '../src/lib/soldkicks-live-direct-auction-timer-worker.mjs';
import {buildAuctionSettlementStore} from '../src/lib/soldkicks-live-direct-auction-settlement-store.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const fixture=name=>readFile(new URL(name,import.meta.url),'utf8');
const sql=name=>fixture('../supabase/release-candidates/soldkicks-live-direct-auction-'+name+'.sql');

test('pre-charge runner fails closed and protects exactly one paid fulfillment',async t=>{
  const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(await fixture('./due-round-739ccdf-schema-fixture.sql'));
  await db.exec(`create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text,
    status text,is_official boolean,is_dropship boolean,model_name text,brand text,us_size numeric,size_system text,photo_urls text[]);
    create table public.orders(
      id uuid primary key default gen_random_uuid(), listing_id uuid references public.sneaker_listings,
      buyer_id uuid not null,seller_id uuid not null,amount_cents int,fee_cents int,stripe_account_id text,
      checkout_expires_at timestamptz,status text,shipping jsonb,checkout_buyer_name text,payment_livemode boolean,
      is_official boolean,is_dropship boolean,stripe_payment_intent_id text unique,stripe_session_id text,
      sneaker_title text,sneaker_size numeric,sneaker_size_system text,sneaker_photo text);
    create unique index one_independent_order on public.orders(listing_id)
      where not is_official and status in ('pending','paid','awaiting_shipment','shipped','delivered');`);
  await db.exec(await sql('due-round'));await db.exec(await sql('durable-settlement'));
  await db.exec(await sql('order-handoff'));
  await db.exec("create table public.live_streams(id uuid primary key,seller_id uuid,status text,pinned_listing_id uuid);");
  await db.exec("alter table public.sneaker_listings add column moderated_at timestamptz, add column live_moderated_at timestamptz;create table public.live_bid_holds(id uuid primary key,listing_id uuid,released_at timestamptz);");
  await db.exec(await sql('stock-gate'));
  await db.exec('create table public.bids(id uuid primary key,listing_id uuid);');
  await db.exec(await sql('legacy-fence'));
  const first=id(1),second=id(2),third=id(3),fourth=id(6),fifth=id(7),buyer=id(4),seller=id(5);
  const address={name:'Sandbox buyer',address:{line1:'1 Test Avenue',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
  const rpc=async(sql,args)=>(await db.query(sql,args)).rows[0].v;
  const count=async table=>(await db.query('select count(*)::int as n from '+table)).rows[0].n;
  const seal=(round,claim,b=buyer,ship=address,consent=id(11))=>rpc('select public.soldkicks_auction_seal_winner_shipping($1,$2,$3,$4,$5) as v',[round,claim,b,consent,ship]);
  const apply=round=>rpc('select public.soldkicks_auction_apply_paid_handoff($1) as v',[round]);
  const record=(round,claim,event,intent,action)=>rpc('select public.soldkicks_auction_queue_verified_terminal($1,$2,$3,$4,$5) as v',[round,claim,event,intent,action]);
  for(const [i,round] of [[0,first],[1,second],[2,third],[3,fourth],[4,fifth]]){
    const listing=id(20+i),claim=id(30+i),intent='pi_SyntheticIntent'+i;
    await db.query("insert into public.sneaker_listings values($1,$2,'live_auction','active',false,false,'Dunk','Fixture',10,'US',array['shoe.webp'])",[listing,seller]);
    await db.query("insert into public.live_streams values($1,$2,'live',$3)",[id(40+i),seller,i===2?id(999):listing]);
    if(i===3)await db.query("insert into public.orders(listing_id,buyer_id,seller_id,status) values($1,$2,$3,'pending')",[listing,buyer,seller]);
    if(i===4)await db.query("insert into public.live_bid_holds(id,listing_id) values($1,$2)",[id(100),listing]);
    await db.query(`insert into soldkicks_auction_direct.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,opened_at,closes_at,state)
      values($1,$2,$3,$4,'acct_FixtureSeller',now()-interval '10 s',now()-interval '1 s','claimed')`,[round,id(40+i),listing,seller]);
    await db.query(`insert into soldkicks_auction_direct.claims(round_id,bid_id,claim_key,consent_id,buyer_id,seller_id,seller_account,amount_cents)
      values($1,$2,$3,$4,$5,$6,'acct_FixtureSeller',1600)`,[round,id(50+i),claim,id(11),buyer,seller]);
    assert.equal(await seal(round,claim,seller),false);
    assert.equal(await seal(round,claim,buyer,address,id(555)),false);
    assert.equal(await seal(round,id(556)),false);
    assert.equal(await seal(round,claim,buyer,{...address,extra:'no'}),false);
    if(i!==1)assert.equal(await seal(round,claim),true);
    const reserved=await rpc('select public.soldkicks_auction_reserve_provider_lane($1,$2,$3,$4,$5) as v',
      [round,claim,'create','soldkicks-auction-v1-create-'+String(i).repeat(64),null]);
    assert.equal(reserved,i===0);
    if(i!==0){
      const claimRow={roundId:round,claimKey:claim,bidId:id(50+i),consentId:id(11),
        buyerId:buyer,sellerId:seller,sellerAccount:'acct_FixtureSeller',customerId:'cus_FixtureBuyer',
        paymentMethodId:'pm_FixtureCard',amountCents:1600,feeCents:112,state:'reserved',intentId:null};
      let providerCalls=0;
      const counted=()=>{providerCalls++;throw Error('provider must not be called');};
      const dbStore=buildAuctionSettlementStore((name,args)=>{
        assert.equal(name,'soldkicks_auction_reserve_provider_lane');
        return rpc('select public.soldkicks_auction_reserve_provider_lane($1,$2,$3,$4,$5) as v',Object.values(args));
      });
      const result=await processDueAuctionRound(round,{store:{...dbStore,
        acquireDueRound:async()=>({outcome:'claimed',roundId:round,claimKey:claim}),
        readFrozenClaim:async()=>claimRow},
        provider:{createIntent:counted,retrieveIntent:counted,confirmIntent:counted}});
      assert.deepEqual(result,{state:'review'});
      assert.equal(providerCalls,0);
      continue;
    }
    await assert.rejects(db.query("insert into public.orders(listing_id,buyer_id,seller_id,status) values($1,$2,$3,'pending')",[listing,buyer,seller]),/handled by its auction room/);
    await assert.rejects(db.query("insert into public.live_bid_holds(id,listing_id) values($1,$2)",[id(101),listing]),/Use the auction room/);
    await assert.rejects(db.query("update public.sneaker_listings set status='sold' where id=$1",[listing]),/Listing reserved/);
    assert.equal(await rpc('select public.soldkicks_auction_reserve_provider_lane($1,$2,$3,$4,$5) as v',
      [round,claim,'create','soldkicks-auction-v1-create-'+String(i).repeat(64),null]),true);
    assert.equal(await seal(round,claim,buyer,{...address,name:'Too late'}),false);
    assert.equal(await rpc('select public.soldkicks_auction_bind_provider_intent($1,$2,$3) as v',[round,claim,intent]),true);
    await db.query("update public.live_streams set pinned_listing_id=null where id=$1",[id(40+i)]);
    assert.equal(await rpc('select public.soldkicks_auction_reserve_provider_lane($1,$2,$3,$4,$5) as v',
      [round,claim,'confirm','soldkicks-auction-v1-confirm-'+String(i).repeat(64),intent]),true);
    assert.equal(await record(round,claim,'evt_SyntheticEvent'+i,intent,i===2?'zero_capture_relist':'paid_order'),'applied');
  }
  assert.equal(await count('soldkicks_auction_direct.winner_stock_reservations'),1);
  assert.equal(await count('soldkicks_auction_direct.provider_attempts'),2);
  await db.query('delete from public.orders where listing_id=$1',[id(23)]);
  assert.equal((await apply(second)).outcome,'unavailable'); // no pre-charge address
  assert.equal((await apply(third)).outcome,'unavailable'); // wrong pin
  assert.equal((await apply(fourth)).outcome,'unavailable'); // legacy order
  assert.equal(await count('public.orders'),0);
  await db.exec("alter table soldkicks_auction_direct.order_notice_handoffs add constraint fixture_fail_notice check(kind<>'seller-new-sale')");
  await assert.rejects(apply(first),/check constraint/);
  for(const table of ['public.orders','soldkicks_auction_direct.canonical_orders','soldkicks_auction_direct.order_notice_handoffs']){
    assert.equal(await count(table),0);
  }
  assert.equal((await db.query('select status from public.sneaker_listings where id=$1',[id(20)])).rows[0].status,'active');
  await db.exec('alter table soldkicks_auction_direct.order_notice_handoffs drop constraint fixture_fail_notice');
  const results=await Promise.all([apply(first),apply(first),apply(first)]);
  assert.deepEqual(results.map(x=>x.outcome).sort(),['applied','duplicate','duplicate']);
  assert.equal(new Set(results.map(x=>x.orderId)).size,1);
  assert.ok(results.every(x=>Object.keys(x).sort().join(',')==='orderId,outcome'));
  assert.deepEqual((await db.query('select shipping from public.orders')).rows,[{shipping:address}]);
  assert.deepEqual((await db.query('select buyer_id,seller_id,amount_cents,fee_cents,status,payment_livemode,is_official from public.orders')).rows,
    [{buyer_id:buyer,seller_id:seller,amount_cents:1600,fee_cents:112,status:'awaiting_shipment',payment_livemode:true,is_official:false}]);
  assert.deepEqual((await db.query('select kind,recipient_id from soldkicks_auction_direct.order_notice_handoffs order by kind')).rows,
    [{kind:'buyer-order-paid',recipient_id:buyer},{kind:'seller-new-sale',recipient_id:seller}]);
  assert.equal((await db.query('select status from public.sneaker_listings where id=$1',[id(20)])).rows[0].status,'sold');
  // A separate official listing still uses its ordinary stock writer.
  await db.query("insert into public.sneaker_listings(id,seller_id,listing_type,status,is_official,is_dropship) values($1,$2,'fixed_price','active',true,false)",[id(200),seller]);
  await db.query("insert into public.orders(listing_id,buyer_id,seller_id,status,is_official) values($1,$2,$3,'pending',true)",[id(200),buyer,seller]);
  assert.equal((await db.query('select count(*)::int as n from public.orders where listing_id=$1 and is_official',[id(200)])).rows[0].n,1);
  await db.exec('set role authenticated');
  await assert.rejects(apply(first),/permission denied/);
  await assert.rejects(seal(first,id(30)),/permission denied/);
  await assert.rejects(db.query('select shipping from soldkicks_auction_direct.order_shipping_snapshot'),/permission denied/);
});
