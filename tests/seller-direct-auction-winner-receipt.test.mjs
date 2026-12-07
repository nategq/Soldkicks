import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {retrieveSandboxWinnerReceipt} from '../src/lib/seller-direct-auction-winner-receipt.mjs';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const buyer=uid(1),seller=uid(2),orderId=uid(3),roundId=uid(4),bidId=uid(5),claimKey=uid(6),consentId=uid(7);
const listing=uid(8),account='acct_sellerSandbox',member='cus_testBuyer',method='pm_testBuyer';
const intentId='pi_testCharge',receipt='https://pay.stripe.com/receipts/payment/test-Receipt_1';
const order={id:orderId,buyer_id:buyer,seller_id:seller,payment_livemode:false,is_official:false,is_dropship:false,
  stripe_account_id:account,stripe_session_id:null,stripe_payment_intent_id:intentId,status:'awaiting_shipment',
  amount_cents:3000,fee_cents:210};
const binding={orderId,buyerId:buyer,sellerId:seller,sellerAccountId:account,intentId,amountCents:3000,feeCents:210,
  roundId,bidId,claimKey,consentId,customerId:member,paymentMethodId:method};
const charge={id:'ch_testCharge',object:'charge',payment_intent:intentId,livemode:false,currency:'usd',status:'succeeded',
  paid:true,captured:true,amount:3000,amount_captured:3000,receipt_url:receipt};
const intent={id:intentId,livemode:false,status:'succeeded',capture_method:'automatic',currency:'usd',amount:3000,
  amount_received:3000,amount_capturable:0,application_fee_amount:210,customer:member,payment_method:method,
  metadata:{sk_scope:'winner-charge-v1',sk_auction:roundId,sk_bid:bidId,sk_claim:claimKey,sk_consent:consentId},
  latest_charge:charge};
const request=(retrieve,extra={})=>retrieveSandboxWinnerReceipt({order,viewerId:buyer,configuredSeller:account,binding,retrieve,...extra});
test('verified buyer read opens only the seller-scoped Stripe receipt',async()=>{
  assert.equal(await request(async(...args)=>{
    assert.deepEqual(args,[intentId,{expand:['latest_charge']},{stripeAccount:account}]);return intent;
  }),receipt);
});
test('wrong role, mode, seller scope, payment ID or fee cause no Stripe lookup',async()=>{
  const noCall=()=>assert.fail('should not consult Stripe for mismatched ledger');
  for(const extra of [
    {viewerId:seller},{configuredSeller:'acct_otherSeller'},
    {binding:{...binding,feeCents:211}},{binding:{...binding,intentId:'pi_otherAccount'}},
    {order:{...order,payment_livemode:true}},{order:{...order,is_official:true}},
    {order:{...order,status:'pending'}},{order:{...order,buyer_id:uid(99)}},
    {binding:{unavailable:true}}, {binding:null},
  ])assert.equal(await request(noCall,extra),null);
});
test('provider must return the exact paid captured charge and a canonical Stripe receipt URL',async()=>{
  for(const x of [
    {...intent,id:'pi_otherIntent'}, {...intent,livemode:true},{...intent,application_fee_amount:215},
    {...intent,status:'requires_action'},{...intent,amount_received:2999},{...intent,transfer_data:{destination:account}},
    {...intent,metadata:{...intent.metadata,sk_consent:uid(42)}},{...intent,latest_charge:'ch_testCharge'},
    ...[
      {...charge,paid:false},{...charge,livemode:true},{...charge,captured:false},{...charge,amount_captured:2000},
      {...charge,payment_intent:'pi_otherIntent'},
      {...charge,receipt_url:'https://example.invalid/receipts/payment/test'},
      {...charge,receipt_url:'https://test:pw@pay.stripe.com/receipts/payment/test'},
      {...charge,receipt_url:'https://pay.stripe.com/unexpected/path'},
      {...charge,receipt_url:'https://pay.stripe.com/receipts/payment/test?next=https://example.invalid'},
    ].map(latest_charge=>({...intent,latest_charge})),
  ])assert.equal(await request(async()=>x),null);
});

test('schema ledger is service-only and denies a non-buyer or mismatched paid-order data',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema soldkicks_direct_qa;create table soldkicks_direct_qa.fixtures(noop int);
    create schema soldkicks_winner_qa;
    create table public.orders(id uuid,listing_id uuid,buyer_id uuid,seller_id uuid,status text,payment_livemode bool,
     is_official bool,is_dropship bool,stripe_session_id text,stripe_payment_intent_id text,stripe_account_id text,
     amount_cents int,fee_cents int);
    create table soldkicks_winner_qa.paid_orders(order_id uuid,round_id uuid,intent_id text);
    create table soldkicks_winner_qa.order_snapshots(round_id uuid,bid_id uuid,buyer_id uuid);
    create table soldkicks_winner_qa.order_fixtures(round_id uuid,listing_id uuid);
    create table soldkicks_winner_qa.rounds(id uuid,seller_id uuid,seller_account text,state text,
     top_bid uuid,claim_key uuid,intent_id text);
    create table soldkicks_winner_qa.bids(id uuid,round_id uuid,buyer_id uuid,amount_cents int,
     consent_id uuid,customer_id text,method_id text);`);
  const migration=await readFile(new URL('../supabase/release-candidates/soldkicks-auction-winner-receipt-sandbox.sql',import.meta.url),'utf8');
  await db.exec(migration);
  await db.query('insert into public.orders values($1,$2,$3,$4,\'awaiting_shipment\',false,false,false,null,$5,$6,3000,210)',
    [orderId,listing,buyer,seller,intentId,account]);
  await db.query('insert into soldkicks_winner_qa.paid_orders values ($1,$2,$3)',[orderId,roundId,intentId]);
  await db.query('insert into soldkicks_winner_qa.order_snapshots values ($1,$2,$3)',[roundId,bidId,buyer]);
  await db.query('insert into soldkicks_winner_qa.order_fixtures values ($1,$2)',[roundId,listing]);
  await db.query("insert into soldkicks_winner_qa.rounds values ($1,$2,$3,'paid',$4,$5,$6)",[roundId,seller,account,bidId,claimKey,intentId]);
  await db.query('insert into soldkicks_winner_qa.bids values ($1,$2,$3,3000,$4,$5,$6)',[bidId,roundId,buyer,consentId,member,method]);
  const lookup=async actor=>(await db.query('select public.soldkicks_winner_order_receipt_qa($1,$2) as data',[orderId,actor])).rows[0].data;
  await db.exec('set role authenticated;');
  await assert.rejects(lookup(buyer),/permission denied/);
  await db.exec('set role anon;');
  await assert.rejects(lookup(buyer),/permission denied/);
  await db.exec('set role service_role;');
  assert.equal(await lookup(seller),null);
  assert.deepEqual(await lookup(buyer),binding);
  await db.exec("reset role; update public.orders set stripe_account_id='acct_unrelated'; set role service_role;");
  assert.deepEqual(await lookup(buyer),{unavailable:true});
});
