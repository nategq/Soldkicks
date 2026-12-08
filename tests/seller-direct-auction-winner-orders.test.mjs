import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {finalizeSandboxAuctionOrder,parseWinnerAuctionShipping} from '../src/lib/seller-direct-auction-winner-orders.mjs';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uid(1),seller=uid(2),roundId=uid(3),consentId=uid(4),bidId=uid(5),listingId=uid(6);
const acct='acct_testSeller', customer='cus_testBuyer', method='pm_testBuyer', sessionId='cs_test_savedBuyer';
const intentId='pi_testWinner', eventId='evt_testWinner', amountCents=1600, feeCents=112;
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-auction-winner-charge',STRIPE_MODE:'test',
  SOLDKICKS_SINGLE_WINNER_SANDBOX:'enabled',SOLDKICKS_CONNECT_SANDBOX_SELLER:acct,
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'};
const shipping={name:'Test buyer',address:{line1:'14 Test Avenue',city:'Testville',state:'NY',postal_code:'11111',country:'US'}};

async function fixture(t,{ship=true}={}){
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(`create role anon;create role authenticated;create role service_role;
    create schema auth;create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    create schema soldkicks_auction_qa; create table soldkicks_auction_qa.rounds(id uuid);
    create schema soldkicks_direct_qa; create table soldkicks_direct_qa.fixtures(id uuid);
    create table public.marketplace_profiles(id uuid primary key);
    create table public.sneaker_listings(
      id uuid primary key,seller_id uuid,model_name text,brand text,listing_type text,status text,is_official boolean,
      is_dropship boolean,us_size numeric,size_system text,photo_urls text[]);
    create table public.orders(
      id uuid primary key default gen_random_uuid(),listing_id uuid not null references public.sneaker_listings,
      buyer_id uuid not null,seller_id uuid not null,amount_cents int,fee_cents int,stripe_account_id text,checkout_expires_at timestamptz,
      status text,shipping jsonb,checkout_buyer_name text,payment_livemode boolean,is_official boolean,is_dropship boolean,
      stripe_payment_intent_id text unique,sneaker_title text,sneaker_size numeric,sneaker_size_system text,sneaker_photo text);
    alter table public.orders enable row level security;
    grant select(id,buyer_id,seller_id,status) on public.orders to authenticated;
    create policy party_order on public.orders for select using(buyer_id=auth.uid() or seller_id=auth.uid());
    create function public.seller_order_addresses() returns table(order_id uuid,shipping jsonb)
      language sql stable security definer set search_path='' as $$select id,o.shipping from public.orders o
      where seller_id=auth.uid() and not is_official and status='awaiting_shipment'$$;
    revoke all on function public.seller_order_addresses() from public,anon;
    grant execute on function public.seller_order_addresses() to authenticated;
    insert into public.marketplace_profiles values ('${actor}'),('${seller}');
    insert into public.sneaker_listings values ('${listingId}','${seller}','Sandbox QA Auction A','SoldKicks',
      'live_auction','active',false,false,10,'US',array['test.webp']);`);
  for(const name of ['soldkicks-auction-winner-charge.sql','soldkicks-auction-winner-order-sandbox.sql']){
    await db.exec(await readFile(new URL('../supabase/release-candidates/'+name,import.meta.url),'utf8'));
  }
  await db.query(`insert into soldkicks_winner_qa.rounds(id,seller_id,seller_account,starts_at,ends_at,min_cents,increment_cents)
    values ($1,$2,$3,now()-interval '10 minutes',now()+interval '2 minutes',1000,100)`,[roundId,seller,acct]);
  await db.query(`insert into soldkicks_winner_qa.consents values ($1,$2,$3,$4,$5,'winner-charge-v1',now())`,[acct,actor,customer,sessionId,consentId]);
  const call=fn=>async(op,arg)=>(await db.query('select public.'+fn+'($1,$2::jsonb) as result',
    [op,JSON.stringify({roundId,sellerAccountId:acct,...arg})])).rows[0].result;
  const rpc=call('soldkicks_winner_charge_qa'), orderRpc=call('soldkicks_winner_order_qa');
  assert.equal(await orderRpc('bind',{actorId:seller,listingId}),true);
  assert.equal(await orderRpc('bid_shipping',{actorId:actor,consentId}),false);
  if(ship)assert.equal(await orderRpc('shipping',{actorId:actor,consentId,shipping}),true);
  const c={actorId:actor,consentId,customerId:customer,paymentMethodId:method,sessionId,amountCents,bidId};
  assert.ok((await rpc('check',c)).checkId);
  assert.equal(await rpc('check_bind',{...c,intentId:'pi_testCheck'}),true);
  assert.equal(await rpc('check_approve',{...c,intentId:'pi_testCheck'}),true);
  assert.equal(await rpc('check_finish',{...c,intentId:'pi_testCheck'}),'passed');
  assert.equal((await rpc('bid',c)).state,'accepted');
  await db.query("update soldkicks_winner_qa.rounds set ends_at=now()-interval '1 minute' where id=$1",[roundId]);
  const claimOrder=async()=>{
    const claim=await rpc('claim',{actorId:seller});assert.ok(claim?.claimKey);
    assert.equal(await rpc('bind',{actorId:seller,bidId,claimKey:claim.claimKey,intentId}),true);
    claim.intentId=intentId;
    const intent={id:intentId,livemode:false,currency:'usd',status:'succeeded',capture_method:'automatic',amount:amountCents,
      amount_received:amountCents,amount_capturable:0,application_fee_amount:feeCents,customer,payment_method:method,
      metadata:{sk_scope:'winner-charge-v1',sk_auction:roundId,sk_bid:bidId,sk_claim:claim.claimKey,sk_consent:consentId}};
    const event={id:eventId,livemode:false,account:acct,type:'payment_intent.succeeded',data:{object:{id:intentId}}};
    return {claim,intent,event};
  };
  return {db,rpc,orderRpc,claimOrder};
}
test('shipping parser accepts an exact private US shape and rejects extras',()=>{
  assert.deepEqual(parseWinnerAuctionShipping(shipping),shipping);
  assert.equal(parseWinnerAuctionShipping({...shipping,address:{...shipping.address,notes:'private'}}),null);
  assert.equal(parseWinnerAuctionShipping({...shipping,address:{...shipping.address,postal_code:11111}}),null);
  assert.equal(parseWinnerAuctionShipping({...shipping,name:'bad\nname'}),null);
});
test('only matched successful seller-scoped evidence creates one paid order and paired private notices',async t=>{
  const {db,rpc,orderRpc,claimOrder}=await fixture(t);
  const {claim,intent,event}=await claimOrder();
  await assert.rejects(rpc('settle',{...claim,outcome:'paid'}),/Verified auction payment required/);
  await assert.rejects(db.query("update public.sneaker_listings set status='queued' where id=$1",[listingId]),/payment in progress/);
  await assert.rejects(db.query("update public.sneaker_listings set us_size=11 where id=$1",[listingId]),/payment in progress/);
  await assert.rejects(db.query(`insert into public.orders(listing_id,buyer_id,seller_id,status,payment_livemode)
    values($1,$2,$3,'pending',false)`,[listingId,actor,seller]),/winner settlement route/);
  assert.equal(await finalizeSandboxAuctionOrder({env,orderRpc,claim,intent:{...intent,status:'requires_action'},event}),null);
  assert.equal(await finalizeSandboxAuctionOrder({env,orderRpc,claim,intent,event:{...event,account:'acct_wrong'}}),null);
  assert.equal(await finalizeSandboxAuctionOrder({env,orderRpc,claim,intent:{...intent,application_fee_amount:111},event}),null);
  assert.equal(await finalizeSandboxAuctionOrder({env:{...env,VERCEL_ENV:'production'},orderRpc,claim,intent,event}),null);
  assert.equal((await db.query('select count(*)::int as n from public.orders')).rows[0].n,0);
  const paid=await finalizeSandboxAuctionOrder({env,orderRpc,claim,intent,event});
  assert.equal(paid.state,'paid');
  const replay=await finalizeSandboxAuctionOrder({env,orderRpc,claim,intent,event});
  assert.equal(replay.state,'duplicate');assert.equal(replay.orderId,paid.orderId);
  const {rows:[order]}=await db.query(`select status,shipping,amount_cents,fee_cents,payment_livemode from public.orders where id=$1`,[paid.orderId]);
  assert.deepEqual(order,{status:'awaiting_shipment',shipping,amount_cents:1600,fee_cents:112,payment_livemode:false});
  assert.deepEqual((await db.query(`select kind,recipient_id from soldkicks_winner_qa.notice_outbox order by kind`)).rows,
    [{kind:'buyer-order-paid',recipient_id:actor},{kind:'seller-new-sale',recipient_id:seller}]);
  assert.equal((await db.query('select status from public.sneaker_listings')).rows[0].status,'sold');
  await db.exec("set role authenticated; select set_config('request.jwt.claim.sub','"+actor+"',false);");
  assert.equal((await db.query('select id from public.orders')).rows.length,1);
  assert.equal((await db.query('select * from public.seller_order_addresses()')).rows.length,0);
  await assert.rejects(db.query('select shipping from public.orders'),/permission denied/);
  await assert.rejects(db.query("select public.soldkicks_winner_order_qa('paid','{}')"),/permission denied/);
  await db.exec("select set_config('request.jwt.claim.sub','"+seller+"',false);");
  assert.deepEqual((await db.query('select shipping from public.seller_order_addresses()')).rows[0].shipping,shipping);
  await db.exec("select set_config('request.jwt.claim.sub','"+uid(100)+"',false);");
  assert.equal((await db.query('select id from public.orders')).rows.length,0);
  assert.equal((await db.query('select * from public.seller_order_addresses()')).rows.length,0);
});
test('missing shipping prevents charge claim, and a declined charge relists without orders or notices',async t=>{
  const {db,rpc,orderRpc,claimOrder}=await fixture(t,{ship:false});
  await assert.rejects(rpc('claim',{actorId:seller}),/Winner shipping was not confirmed/);
  assert.equal((await db.query('select state from soldkicks_winner_qa.rounds')).rows[0].state,'open');
  assert.equal(await orderRpc('shipping',{actorId:actor,consentId,shipping}),true);
  const {claim}=await claimOrder();
  const failed=await rpc('settle',{...claim,outcome:'failed'});
  assert.equal(failed.state,'failed');assert.ok(failed.relistId);
  assert.equal((await db.query('select count(*)::int as n from public.orders')).rows[0].n,0);
  assert.equal((await db.query('select count(*)::int as n from soldkicks_winner_qa.notice_outbox')).rows[0].n,0);
  assert.deepEqual((await db.query('select round_id,active from soldkicks_winner_qa.order_fixtures where active')).rows,
    [{round_id:failed.relistId,active:true}]);
});
