import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {processDueAuctionRound} from '../src/lib/soldkicks-live-direct-auction-timer-worker.mjs';
import {buildAuctionSettlementStore} from '../src/lib/soldkicks-live-direct-auction-settlement-store.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const file=path=>readFile(new URL(path,import.meta.url),'utf8');
const sql=name=>file('../supabase/release-candidates/soldkicks-live-direct-auction-'+name+'.sql');

test('two exact buyer shipping confirmations are required and the real worker seals only the frozen winner’s address',async t=>{
 const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(await file('./due-round-739ccdf-schema-fixture.sql'));
 await db.exec(`create table public.live_streams(id uuid primary key,seller_id uuid,status text,pinned_listing_id uuid);
  create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text,
    status text,is_official bool,is_dropship bool,model_name text,brand text,us_size numeric,size_system text,photo_urls text[],
    moderated_at timestamptz,live_moderated_at timestamptz);
  create table public.orders(id uuid primary key default gen_random_uuid(),listing_id uuid, buyer_id uuid,seller_id uuid,amount_cents int,fee_cents int,
    stripe_account_id text,checkout_expires_at timestamptz,status text,shipping jsonb,checkout_buyer_name text,payment_livemode bool,
    is_official bool,is_dropship bool,stripe_payment_intent_id text unique,stripe_session_id text,sneaker_title text,
    sneaker_size numeric,sneaker_size_system text,sneaker_photo text);
  create table public.live_bid_holds(id uuid primary key,listing_id uuid,released_at timestamptz);`);
 for(const name of ['due-round','durable-settlement','order-handoff','stock-gate'])await db.exec(await sql(name));
 await db.exec(`create table soldkicks_auction_direct.host_preparations(round_id uuid primary key,room_id uuid,listing_id uuid,
    seller_id uuid,seller_account text,buyer_a uuid,buyer_b uuid,state text,prepare_until timestamptz);`);
 await db.exec(await sql('buyer-setup'));
 await db.exec(await sql('buyer-shipping'));
 const [round,room,listing,seller,buyerA,buyerB,claim,bid,consentA,consentB]=[1,2,3,4,5,6,7,8,9,10].map(id);
 const account='acct_SyntheticSeller';
 const shippingA={name:'Buyer A',address:{line1:'1 Test Avenue',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
 const shippingB={...shippingA,name:'Buyer B'};
 const rpc=async(q,args)=>(await db.query(q,args)).rows[0].v;
 const save=(buyer,consent,shipping)=>rpc('select public.soldkicks_auction_save_buyer_shipping($1,$2,$3,$4,$5) as v',[room,round,buyer,consent,shipping]);
 const has=(buyer,consent)=>rpc('select public.soldkicks_auction_has_buyer_shipping($1,$2,$3,$4) as v',[room,round,buyer,consent]);
 const publish=()=>db.query(`insert into soldkicks_auction_direct.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,opened_at,closes_at)
    values($1,$2,$3,$4,$5,clock_timestamp(),clock_timestamp()+interval '300 milliseconds')`,[round,room,listing,seller,account]);
 await db.query("insert into public.live_streams values($1,$2,'live',$3)",[room,seller,listing]);
 await db.query("insert into public.sneaker_listings(id,seller_id,listing_type,status,is_official,is_dropship) values($1,$2,'live_auction','active',false,false)",[listing,seller]);
 await db.query("insert into soldkicks_auction_direct.host_preparations values($1,$2,$3,$4,$5,$6,$7,'preparing',clock_timestamp()+interval '1 hour')",
  [round,room,listing,seller,account,buyerA,buyerB]);
 for(const [buyer,consent,suffix] of [[buyerA,consentA,'Alice'],[buyerB,consentB,'Beto']]){
  await db.query(`insert into soldkicks_auction_direct.buyer_setup_consent(round_id,room_id,buyer_id,account_id,consent_id,
   customer_id,session_id,setup_intent_id,payment_method_id,state,verified_at)
   values($1,$2,$3,$4,$5,$6,$7,$8,$9,'ready',clock_timestamp())`,
  [round,room,buyer,account,consent,'cus_'+suffix,'cs_live_'+suffix,'seti_'+suffix,'pm_'+suffix]);
 }
 await db.exec('set role authenticated');
 await assert.rejects(save(buyerA,consentA,shippingA),/permission denied/);
 await db.exec('reset role');
 assert.equal(await save(buyerA,consentB,shippingA),false);
 assert.equal(await save(buyerA,consentA,{...shippingA,address:{...shippingA.address,state:'ZZ'}}),false);
 assert.equal(await save(buyerA,consentA,shippingA),true);
 assert.equal(await has(buyerA,consentA),true);assert.equal(await has(buyerA,consentB),false);
 await assert.rejects(publish(),/Both buyers/);
 assert.equal(await save(buyerB,consentB,shippingB),true);
 await publish();
 await db.query("update soldkicks_auction_direct.host_preparations set state='published' where round_id=$1",[round]);
 assert.equal(await save(buyerA,consentA,{...shippingA,name:'Too late'}),false);
 await new Promise(resolve=>setTimeout(resolve,350));
 await db.query("update soldkicks_auction_direct.due_rounds set state='claimed' where round_id=$1",[round]);
 await db.query(`insert into soldkicks_auction_direct.claims(round_id,bid_id,claim_key,consent_id,buyer_id,seller_id,seller_account,amount_cents)
  values($1,$2,$3,$4,$5,$6,$7,1600)`,[round,bid,claim,consentA,buyerA,seller,account]);
 const stored={roundId:round,claimKey:claim,bidId:bid,consentId:consentA,buyerId:buyerA,sellerId:seller,sellerAccount:account,
  customerId:'cus_Alice',paymentMethodId:'pm_Alice',amountCents:1600,feeCents:112,state:'reserved',intentId:null};
 const privateRpc=buildAuctionSettlementStore((name,args)=>rpc('select public.'+name+'('+Object.values(args).map((_,i)=>'$'+(i+1)).join(',')+') as v',Object.values(args)));
 const store={...privateRpc,acquireDueRound:async()=>({outcome:'existing_claim',roundId:round,claimKey:claim}),readFrozenClaim:async()=>stored};
 const providerCalls=[];
 const wrapper=(status,amountReceived=0)=>({stripeAccount:account,intent:{id:'pi_shippingFixture',livemode:true,
  metadata:{soldkicks_auction_round:round,soldkicks_auction_claim:claim},customer:'cus_Alice',payment_method:'pm_Alice',
  currency:'usd',amount:1600,application_fee_amount:112,capture_method:'automatic',status,
  amount_received:amountReceived,amount_capturable:0}});
 const provider={async createIntent(){
   providerCalls.push('create');
   const snapshot=(await db.query('select shipping from soldkicks_auction_direct.order_shipping_snapshot where round_id=$1',[round])).rows[0]?.shipping;
   assert.deepEqual(snapshot,shippingA);
   return wrapper('requires_confirmation');
  },
  async retrieveIntent(){providerCalls.push('retrieve');return wrapper('requires_confirmation');},
  async confirmIntent(){providerCalls.push('confirm');return wrapper('succeeded',1600);}
 };
 await db.exec('set role service_role');
 await assert.rejects(rpc('select public.soldkicks_auction_seal_winner_shipping($1,$2,$3,$4,$5) as v',
   [round,claim,buyerA,consentA,shippingB]),/permission denied/);
 await assert.rejects(db.query('select shipping from soldkicks_auction_direct.buyer_shipping_evidence'),/permission denied/);
 await db.exec('reset role');
 // Synthetic fault: buyer address missing or belongs to another account. No other buyer may substitute.
 await db.query("update soldkicks_auction_direct.buyer_shipping_evidence set account_id='acct_Unrelated' where buyer_id=$1",[buyerA]);
 assert.deepEqual(await processDueAuctionRound(round,{store,provider}),{state:'review'});
 assert.deepEqual(providerCalls,[]);
 await db.query("update soldkicks_auction_direct.buyer_shipping_evidence set account_id=$2 where buyer_id=$1",[buyerA,account]);
 assert.deepEqual(await processDueAuctionRound(round,{store,provider}),{state:'await_signed_terminal'});
 assert.deepEqual(providerCalls,['create','retrieve','confirm']);
 assert.equal((await db.query('select count(*)::int n from public.orders')).rows[0].n,0);
});
