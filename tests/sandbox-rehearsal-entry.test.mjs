import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {handleWinnerAuction,handleWinnerAuctionRoom} from '../src/lib/seller-direct-auction-winner-charge.mjs';

const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [seller,buyer,other,room,listing,otherBuyer]=[1,2,3,4,5,6].map(uuid);
const account='acct_sandboxExample', origin='https://soldkicks-qa.vercel.app';
const env={VERCEL_ENV:'preview', VERCEL_GIT_COMMIT_REF:'soldkicks-auction-winner-charge',
  VERCEL_URL:'soldkicks-qa.vercel.app',STRIPE_MODE:'test',SOLDKICKS_SINGLE_WINNER_SANDBOX:'enabled',
  SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET:'whsec_onlySyntheticTesting',SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_test_onlySynthetic',
  SOLDKICKS_CONNECT_SANDBOX_SELLER:account,NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  SOLDKICKS_WINNER_QA_ORDERS:'enabled',SOLDKICKS_WINNER_QA_ENTRY:'enabled',
  SOLDKICKS_WINNER_QA_BUYERS:[buyer,otherBuyer].join(',')};
const endpoint=origin+'/api/sandbox/auction-winner-charge';
const sellerObject={id:account,country:'US',charges_enabled:true,payouts_enabled:true,metadata:{profile_id:seller},
  capabilities:{card_payments:'active'},controller:{fees:{payer:'account'},losses:{payments:'stripe'},
    requirement_collection:'stripe',stripe_dashboard:{type:'full'}}};
const shipping={name:'Test Buyer',address:{line1:'10 Test Avenue',city:'Test City',state:'NY',postal_code:'10001',country:'US'}};
async function fixture(t){
  let customerCalls=0, rejectStripe=false;
  const sessions=new Map();
  class Stripe {
    accounts={retrieve:async()=>sellerObject};
    customers={create:async(p,o)=>{
      assert.equal(o.stripeAccount,account);
      assert.equal(o.idempotencyKey,'sk-winner-qa-buyer-'+p.metadata.sk_profile);
      customerCalls++;
      return {id:'cus_test'+customerCalls,livemode:false};
    }};
    checkout={sessions:{create:async(p,o)=>{
      assert.equal(o.stripeAccount,account);
      assert.equal(p.mode,'setup');
      assert.deepEqual(p.allowed_payment_method_types,['card']);
      assert.equal(p.payment_method_types,undefined);
      assert.equal(p.success_url,origin+'/live/'+room+'?auctionCard=complete');
      assert.equal(p.cancel_url,origin+'/live/'+room+'?auctionCard=canceled');
      if(rejectStripe)throw new Error('private provider details');
      const id='cs_test_setup'+customerCalls;
      sessions.set(p.customer,{id,mode:'setup',customer:p.customer,status:'open',livemode:false,
        metadata:p.metadata,setup_intent:{livemode:false,status:'succeeded',usage:'off_session',
          customer:p.customer,metadata:p.setup_intent_data.metadata,payment_method:{type:'card',customer:p.customer,id:'pm_test_example'}}});
      return {id,livemode:false,url:'https://checkout.stripe.com/test-setup'};
    },retrieve:async id=>[...sessions.values()].find(s=>s.id===id)}};
  }
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema soldkicks_auction_qa; create table soldkicks_auction_qa.rounds(id uuid);
    create schema soldkicks_direct_qa; create table soldkicks_direct_qa.fixtures(id uuid);
    create table public.marketplace_profiles(id uuid primary key,seller_verified boolean,
      stripe_account_id text,stripe_account_country text);
    create table public.live_streams(id uuid primary key,seller_id uuid,status text,pinned_listing_id uuid);
    create table public.sneaker_listings(id uuid primary key,seller_id uuid,model_name text,brand text,listing_type text,
      status text,is_official boolean,is_dropship boolean,us_size numeric,size_system text,photo_urls text[],
      stream_id uuid,price_cents int,ends_at timestamptz,live_auto_payment boolean);
    create table public.orders(id uuid primary key,listing_id uuid,status text);
    insert into public.marketplace_profiles values ('${seller}',true,'${account}','US'),
      ('${buyer}',false,null,null),('${other}',false,null,null),('${otherBuyer}',false,null,null);
    insert into public.live_streams values ('${room}','${seller}','live',null);
    insert into public.sneaker_listings values ('${listing}','${seller}','Test sneaker','Test','live_auction',
      'queued',false,false,9,'US',array['shoe.webp'],null,1500,null,false);`);
  for(const name of ['winner-charge','winner-room'])await db.exec(await readFile(
    new URL('../supabase/release-candidates/soldkicks-auction-'+name+'.sql',import.meta.url),'utf8'));
  await db.exec(`create table soldkicks_winner_qa.order_fixtures(round_id uuid primary key references soldkicks_winner_qa.rounds(id),listing_id uuid not null,active boolean not null default true);
    create table soldkicks_winner_qa.shipping_consents(seller_account text,buyer_id uuid,consent_id uuid,shipping jsonb);
    create function public.soldkicks_winner_order_qa(op text,arg jsonb) returns jsonb language plpgsql as \$\$
    begin
      if op='fixture' then return to_jsonb(exists(select 1 from soldkicks_winner_qa.order_fixtures where round_id=(arg->>'roundId')::uuid and active));
      elsif op='shipping' then
        insert into soldkicks_winner_qa.shipping_consents values(arg->>'sellerAccountId',(arg->>'actorId')::uuid,(arg->>'consentId')::uuid,arg->'shipping');
        return 'true'::jsonb;
      elsif op='bid_shipping' then
        return to_jsonb(exists(select 1 from soldkicks_winner_qa.shipping_consents where consent_id=(arg->>'consentId')::uuid));
      end if; return null; end \$\$;`);
  for(const name of ['rehearsal-entry','ready-before-clock'])await db.exec(await readFile(
    new URL('../supabase/release-candidates/soldkicks-auction-'+name+'.sql',import.meta.url),'utf8'));
  const client=()=>({rpc:async(name,{op,arg})=>{
    assert.match(name,/^soldkicks_winner_(?:order|charge|room)_qa$|^soldkicks_rehearsal_entry_qa$/);
    return {data:(await db.query('select public.'+name+'($1,$2::jsonb) value',[op,JSON.stringify(arg)])).rows[0].value};
  }});
  return {db,cust:()=>customerCalls,sessions,providerDown:value=>{rejectStripe=value;},
    get:(id,verify=false)=>handleWinnerAuctionRoom(new Request(endpoint+'?roomId='+room+(verify?'&verifyCard=1':'')),{env,client,Stripe,loadViewer:async()=>({id,email_confirmed_at:'yes'})}),
    post:(id,body,overrides={})=>handleWinnerAuction(new Request(endpoint,{method:'POST',body:JSON.stringify({roomId:room,...body}),
      headers:{origin,'content-type':'application/json'}}),{env:{...env,...overrides},client,Stripe,loadViewer:async()=>({id,email_confirmed_at:'yes'})})};
}

const setup={type:'setup',consent:'winner-charge-v1',shipping};
const prepare={type:'prepare-room',listingId:listing,openingBidCents:2100};
const start={type:'start-room'};
const read=async r=>(await r).json();
test('two existing Sandbox buyers must each finish Stripe before seller can start the exact five-minute round',async t=>{
  const {db,get,post,cust,sessions}=await fixture(t);
  assert.equal((await get(buyer)).status,404);
  assert.equal((await post(other,prepare)).status,403);
  assert.equal((await post(seller,prepare,{VERCEL_ENV:'production'})).status,404);
  const round=await read(post(seller,prepare));
  assert.equal(round.state,'preparing');
  assert.deepEqual(await read(post(seller,prepare)),round);
  assert.equal((await get(other)).status,404);
  assert.equal((await post(other,setup)).status,409);
  assert.equal((await post(seller,setup)).status,403);
  assert.equal((await post(seller,start)).status,409);
  assert.equal((await post(buyer,start)).status,403);
  for(const id of [buyer,otherBuyer]){
    const status=await read(get(id));
    assert.equal(status.listingId,listing);
    assert.equal(status.state,'preparing');
    assert.equal(status.nextCents,2100);
    assert.equal(status.startsAt,null);
    assert.equal(status.endsAt,null);
    assert.equal(status.readyToBid,false);
  }
  assert.equal(cust(),0);
  assert.equal((await post(buyer,{...setup,consent:'wrong'})).status,400);
  for(const id of [buyer,otherBuyer]){
    const res=await post(id,setup);
    assert.equal(res.status,200);
    assert.match((await res.json()).url,/\/test-setup$/);
    assert.equal((await read(get(id,true))).readyToBid,false);
  }
  assert.equal(cust(),2);
  assert.equal((await read(get(seller))).readyCount,0);
  assert.equal((await post(buyer,{type:'bid',roundId:round.roundId,bidId:uuid(9),amountCents:2100})).status,409);
  sessions.get('cus_test1').status='complete';
  assert.equal((await read(get(buyer,true))).readyToBid,true);
  assert.equal((await read(get(otherBuyer))).readyToBid,false);
  assert.equal((await read(get(seller))).readyCount,1);
  assert.equal((await post(seller,start)).status,409);
  sessions.get('cus_test2').status='complete';
  assert.equal((await read(get(otherBuyer,true))).readyToBid,true);
  assert.equal((await read(get(seller))).readyCount,2);
  assert.equal((await post(buyer,setup)).status,409);
  const started=await read(post(seller,start));
  assert.deepEqual(started,{...round,state:'open'});
  const status=await read(get(seller));
  assert.equal(Date.parse(status.endsAt)-Date.parse(status.startsAt),300000);
  assert.deepEqual(await read(post(seller,start)),started);
  assert.equal((await read(get(seller))).endsAt,status.endsAt);
  assert.equal((await db.query('select count(*)::int n from soldkicks_winner_qa.rounds')).rows[0].n,1);
  assert.equal((await db.query('select count(*)::int n from public.orders')).rows[0].n,0);
  await assert.rejects(db.query("update public.live_streams set status='ended' where id=$1",[room]),/wait for the sandbox auction/i);
  assert.equal((await db.query("select has_function_privilege('authenticated','public.soldkicks_rehearsal_entry_qa(text,jsonb)','execute') as allowed")).rows[0].allowed,false);
});
test('provider failure gives safe detail and canceling preparation restores the queued sneaker without ending video',async t=>{
  const {db,post,get,providerDown}=await fixture(t);
  const round=await read(post(seller,prepare));
  providerDown(true);
  const rejected=await post(buyer,setup);
  assert.equal(rejected.status,503);
  const failure=await rejected.json();
  assert.equal(failure.code,'stripe_checkout');
  assert.match(failure.error,/Stripe could not create a test Checkout session/);
  assert.doesNotMatch(failure.error,/private provider details/);
  assert.equal((await read(get(buyer))).readyToBid,false);
  assert.equal((await post(buyer,{type:'cancel',roundId:round.roundId})).status,409);
  assert.equal((await post(seller,{type:'cancel',roundId:round.roundId})).status,200);
  assert.deepEqual((await db.query('select status,pinned_listing_id from public.live_streams')).rows[0],{status:'live',pinned_listing_id:null});
  assert.deepEqual((await db.query('select status,stream_id from public.sneaker_listings')).rows[0],{status:'queued',stream_id:null});
  assert.equal((await post(seller,prepare)).status,200);
});
