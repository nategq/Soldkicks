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
  let customerCalls=0;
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
      return {id:'cs_test_setup'+customerCalls,livemode:false,url:'https://checkout.stripe.com/test-setup'};
    }}};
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
  await db.exec(`create table soldkicks_winner_qa.order_fixtures(round_id uuid primary key references soldkicks_winner_qa.rounds(id),listing_id uuid not null);
    create function public.soldkicks_winner_order_qa(op text,arg jsonb) returns jsonb language sql as \$\$
    select case when op='fixture' then to_jsonb(exists(select 1 from soldkicks_winner_qa.order_fixtures where round_id=(arg->>'roundId')::uuid))
      when op='shipping' then 'true'::jsonb end \$\$;`);
  await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-auction-rehearsal-entry.sql',import.meta.url),'utf8'));
  const client=()=>({rpc:async(name,{op,arg})=>{
    assert.match(name,/^soldkicks_winner_(?:order|charge|room)_qa$|^soldkicks_rehearsal_entry_qa$/);
    return {data:(await db.query('select public.'+name+'($1,$2::jsonb) value',[op,JSON.stringify(arg)])).rows[0].value};
  }});
  return {db,cust:()=>customerCalls,
    get:(id)=>handleWinnerAuctionRoom(new Request(endpoint+'?roomId='+room),{env,client,Stripe,loadViewer:async()=>({id,email_confirmed_at:'yes'})}),
    post:(id,body,overrides={})=>handleWinnerAuction(new Request(endpoint,{method:'POST',body:JSON.stringify({roomId:room,...body}),
      headers:{origin,'content-type':'application/json'}}),{env:{...env,...overrides},client,Stripe,loadViewer:async()=>({id,email_confirmed_at:'yes'})})};
}

test('queued sneaker starts one private Sandbox round; both authorized buyers see it before consent',async t=>{
  const {db,get,post,cust}=await fixture(t);
  assert.equal((await get(buyer)).status,404);
  assert.equal((await post(other,{type:'start',listingId:listing})).status,403);
  assert.equal((await post(seller,{type:'start',listingId:listing},{VERCEL_ENV:'production'})).status,404);
  const first=await post(seller,{type:'start',listingId:listing});
  assert.equal(first.status,200);
  const round=await first.json();
  assert.deepEqual(await (await post(seller,{type:'start',listingId:listing})).json(),round);
  assert.equal((await get(other)).status,404);
  assert.equal((await post(other,{type:'setup',consent:'winner-charge-v1',shipping})).status,409);
  for(const id of [buyer,otherBuyer]){
    const r=await get(id);assert.equal(r.status,200);assert.equal((await r.json()).listingId,listing);
  }
  assert.equal(cust(),0);
  assert.equal((await db.query('select count(*)::int n from soldkicks_winner_qa.consents')).rows[0].n,0);
  assert.equal((await post(buyer,{type:'setup',consent:'wrong',shipping})).status,400);
  assert.equal(cust(),0);
  for(const id of [buyer,otherBuyer]){
    const setup=await post(id,{type:'setup',consent:'winner-charge-v1',shipping});
    assert.equal(setup.status,200);
    assert.match((await setup.json()).url,/\/test-setup$/);
  }
  assert.equal(cust(),2);
  assert.equal((await db.query('select count(*)::int n from soldkicks_winner_qa.rounds')).rows[0].n,1);
  assert.deepEqual((await db.query('select status,pinned_listing_id from public.live_streams')).rows[0],{status:'live',pinned_listing_id:listing});
  await assert.rejects(db.query("update public.live_streams set status='ended' where id=$1",[room]),/wait for the sandbox auction/i);
  const listingAfter=(await db.query('select status,live_auto_payment from public.sneaker_listings where id=$1',[listing])).rows[0];
  assert.deepEqual(listingAfter,{status:'active',live_auto_payment:false});
  assert.equal((await db.query('select count(*)::int n from public.orders')).rows[0].n,0);
  assert.equal((await db.query("select has_function_privilege('authenticated','public.soldkicks_rehearsal_entry_qa(text,jsonb)','execute') as allowed")).rows[0].allowed,false);
});
