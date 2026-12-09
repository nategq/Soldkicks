// Disposable local DB + synthetic provider proof. No hosted Stripe calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {composeMultiSellerAuctionSandbox} from '../scripts/soldkicks-compose-multi-seller-auction-sandbox.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [sellerA,sellerB,buyerA,buyerB]=[1,2,3,4].map(id);
const accA='acct_IsolatedSellerA1',accB='acct_IsolatedSellerB2';
const platform='acct_1UhOA1LgC2aFSiLC',origin='https://isolated-fixture.vercel.app';
const schema='soldkicks_auction_multi_test',prefix='soldkicks_auction_multi_test_';
const compose=composeMultiSellerAuctionSandbox();

test('separate Sandbox writer serves exact transport and settles independent seller scopes only',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec("create role anon;create role authenticated;create role service_role;create table public.orders(sentinel text);insert into public.orders values('untouched');");
 await assert.rejects(db.exec(compose),/Not an approved/);
 await db.exec('rollback');
 await db.exec("set soldkicks.multi_seller_sandbox_install_scope='uorfkmptxsgwdkezacyc:stripe-test:multi-seller-auctions-v1';"+
  "set soldkicks.multi_seller_sandbox_origin='"+origin+"';create schema soldkicks_auction_direct;");
 await assert.rejects(db.exec(compose),/Not an approved/);
 await db.exec('rollback; drop schema soldkicks_auction_direct; create schema soldkicks_auction_preview');
 await db.exec(compose);
 const rpc=async(n,...args)=>(await db.query('select public.'+prefix+n+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 const attest=(p=platform,o=origin)=>rpc('assert_scope',p,o);
 assert.equal(await attest(),null);
 for(const actor of [sellerA,sellerB,buyerA,buyerB])await db.query('insert into '+schema+'.marketplace_profiles(id) values($1)',[actor]);
 const register=(seller,account)=>db.query('insert into '+schema+".soldkicks_live_direct_seller_pilot(profile_id,consent_version,stripe_account_id) values($1,'soldkicks-live-direct-onboarding-v1',$2)",[seller,account]);
 await assert.rejects(register(sellerA,'acct_1Uk6uMQ6vSdwFPCm'),/violates check constraint/);
 await assert.rejects(register(sellerA,'acct_1UhZiHLXC9a8QD9m'),/violates check constraint/);
 await assert.rejects(register(sellerA,'acct_1Ujk8ALgC2nAxcaz'),/violates check constraint/);
 await register(sellerA,accA);assert.equal(await attest(),null);
 await register(sellerB,accB);
 assert.deepEqual(await attest(),{state:'sandbox_verified',databaseRef:'uorfkmptxsgwdkezacyc'});
 assert.equal(await attest('acct_LivePlatformA'),null);
 assert.equal(await attest(platform,'https://other.vercel.app'),null);
 await db.exec('set role authenticated');await assert.rejects(attest(),/permission denied/);
 await assert.rejects(rpc('write_verified_bid',id(9),buyerA,id(99),1000),/permission denied/);
 await db.exec('reset role; set role service_role');
 await assert.rejects(db.query('select * from '+schema+'.claims'),/permission denied/);
 assert.deepEqual(await rpc('write_verified_bid',id(9),buyerA,id(99),1000),{outcome:'unavailable'});
 await db.exec('reset role');
 const saved=[];
 for(const [n,host,account] of [[1,sellerA,accA],[2,sellerB,accB]]){
  const room=id(n*10),listing=id(n*10+1);
  await db.query('insert into '+schema+".live_streams(id,seller_id,status) values($1,$2,'preparing')",[room,host]);
  await db.query('insert into '+schema+".sneaker_listings(id,seller_id,listing_type,status,photo_urls,price_cents,brand,model_name,us_size,size_system) values($1,$2,'live_auction','queued',array['shoe.webp'],500,'Fixture','Sneaker',10,'US')",[listing,host]);
  const hostOp=(op,round=null,item=null,amount=null)=>rpc('pilot_host',op,host,account,room,round,item,amount,...(op==='open_broadcast'?[buyerA,buyerB]:[]));
  assert.equal((await hostOp('open_broadcast')).state,'live');
  const {roundId:round}=await hostOp('prepare',null,listing,1300);
  const leases=[];
  for(const [i,buyer] of [buyerA,buyerB].entries()){
   const suffix='Fixture'+n+i,customer='cus_'+suffix,session='cs_test_'+suffix,method='pm_'+suffix;
   const {consentId}=await rpc('reserve_buyer_setup',room,round,buyer,customer,'soldkicks-direct-auction-card-v1');
   assert.equal(await rpc('bind_buyer_setup',room,round,buyer,consentId,session),true);
   assert.equal(await rpc('mark_buyer_setup_ready',room,round,buyer,consentId,session,'seti_'+suffix,method),true);
   const addr={name:'Synthetic Buyer',address:{line1:'1 Fixture Lane',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
   assert.equal(await rpc('save_actor_shipping',room,round,buyer,host,account,addr),true);
   leases.push({buyer,consentId,customer,method,suffix});
  }
  assert.equal((await hostOp('start',round)).state,'open');
  for(const [i,{buyer,consentId,customer,method,suffix}] of leases.entries()){
   const attempt=await rpc('reserve_entry',round,buyer,consentId,account,customer,method);
   assert.equal(attempt.outcome,'reserved');
   const values=[round,buyer,attempt.attemptKey,account,customer,method,'pi_Hold'+suffix,'canceled','usd',1000,1000,0];
   assert.equal((await rpc('record_released_entry',...values,true,new Date().toISOString())).outcome,'invalid_proof');
   assert.equal((await rpc('record_released_entry',...values,false,new Date().toISOString())).outcome,'released');
   assert.equal((await rpc('write_verified_bid',round,buyer,id(n*100+i),1300+i*100)).outcome,'accepted');
  }
  assert.equal((await rpc('acquire_mapped_round',room,round)).outcome,'not_due');
  // Discardable fixture clock only. No hosted clock or real Stripe alteration.
  await db.exec('alter table '+schema+'.due_rounds disable trigger soldkicks_direct_due_round_fence');
  await db.query('update '+schema+'.due_rounds set closes_at=clock_timestamp() where round_id=$1',[round]);
  await db.exec('alter table '+schema+'.due_rounds enable trigger soldkicks_direct_due_round_fence;set role service_role');
  const exact=await rpc('read_exact_room_round',room,round);
  assert.equal(exact.sellerId,host);assert.equal(exact.sellerAccount,account);
  assert.equal(await rpc('read_exact_room_round',id(888),round),null);
  const acquired=await rpc('acquire_mapped_round',room,round);
  assert.equal(acquired.outcome,'claimed');
  const claim=await rpc('read_exact_claim',round,acquired.claimKey);
  assert.equal(claim.buyerId,buyerB);assert.equal(claim.sellerAccount,account);assert.equal(claim.feeCents,98);
  assert.equal(await rpc('reserve_provider_lane',round,claim.claimKey,'create','soldkicks-auction-v1-create-'+(n===1?'a':'b').repeat(64),null),true);
  const intent='pi_WinningFixture'+n;
  assert.equal(await rpc('bind_provider_intent',round,claim.claimKey,intent),true);
  assert.equal(await rpc('bind_provider_intent',round,claim.claimKey,'pi_InjectedOther'),false);
  assert.equal(await rpc('read_winner_auth_claim',room,round,buyerA),null);
  assert.equal((await rpc('read_winner_auth_claim',room,round,buyerB)).roomId,room);
  const authKey='soldkicks-win-auth-v1-'+(n===1?'a':'b').repeat(64);
  assert.equal(await rpc('reserve_winner_auth',room,round,buyerB,claim.claimKey,intent,authKey),true);
  assert.equal(await rpc('reserve_winner_auth',room,round,buyerA,claim.claimKey,intent,authKey),false);
  const event=['evt_SignedFixture'+n,intent,n===1?'paid_order':'zero_capture_relist'];
  assert.equal(await rpc('consume_verified_terminal',round,claim.claimKey,...event),'applied');
  assert.equal(await rpc('consume_verified_terminal',round,claim.claimKey,...event),'duplicate');
  assert.equal(await rpc('read_winner_auth_claim',room,round,buyerB),null);
  assert.equal(await rpc('release_paid_room',round),n===1?'applied':'review');
  await db.exec('reset role');
  saved.push({round,claim,account});
 }
 const again=await rpc('read_exact_claim',saved[0].round,saved[1].claim.claimKey);
 assert.equal(again,null);
 const orders=(await db.query('select seller_id,stripe_account_id,payment_livemode,amount_cents,fee_cents from '+schema+'.orders')).rows;
 assert.deepEqual(orders,[{seller_id:sellerA,stripe_account_id:accA,payment_livemode:false,amount_cents:1400,fee_cents:98}]);
 assert.deepEqual((await db.query('select * from public.orders')).rows,[{sentinel:'untouched'}]);
});

test('verified historical Sandbox binding alone can enter isolated settlement without rebind',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const seller='19ea7346-52ca-45c4-a575-f898fd04ed5d',account='acct_1Ujk8ALgC2nAxcaz';
 await db.exec(`create role anon;create role authenticated;create role service_role;
 set soldkicks.multi_seller_sandbox_install_scope='uorfkmptxsgwdkezacyc:stripe-test:multi-seller-auctions-v1';
 set soldkicks.multi_seller_sandbox_origin='${origin}';
 set soldkicks.open_seller_preview_install_scope='uorfkmptxsgwdkezacyc:stripe-test:open-seller-enrollment-v1';
 create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean not null);
 create table public.marketplace_profiles(id uuid primary key,stripe_account_id text,stripe_preview_account_id text);
 create table public.sneaker_listings(seller_id uuid,is_official bool);
 create function public.marketplace_account_is_banned(uuid) returns bool language sql as 'select false';
 create function public.marketplace_user_trade_restricted(uuid) returns bool language sql as 'select false';`);
 const {readFile}=await import('node:fs/promises');
 await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-preview-open-seller-enrollment.sql',import.meta.url),'utf8'));
 await db.exec(compose);
 await db.query('insert into auth.users values($1,$2,clock_timestamp(),false)',[seller,'nategq+soldkicks-preview-host@gmail.com']);
 await db.query('insert into public.marketplace_profiles values($1,null,$2)',[seller,account]);
 const second='896d353c-2422-4a5e-9f5e-a4e276fc514b',secondAccount='acct_1UkZ7LLgC2TriSn5';
 await db.query("insert into auth.users values($1,'sandbox-b@example.test',clock_timestamp(),false)",[second]);
 await db.query('insert into public.marketplace_profiles values($1,null,null)',[second]);
 const attest=async(a=seller,m='test',p=seller,c=account)=>(await db.query('select public.'+prefix+'attest_historical_seller($1,$2,$3,$4,$5,$6) as v',
   [p,c,platform,origin,a,m])).rows[0].v;
 assert.equal(await attest(),false);
 await db.query('insert into soldkicks_preview_open_seller.roster(profile_id,enabled) values($1,true)',[seller]);
 await db.exec('set role authenticated');await assert.rejects(attest(),/permission denied/);
 await db.exec('reset role; set role service_role');
 assert.equal(await attest(sellerB),false);assert.equal(await attest(seller,'live'),false);
 assert.equal(await attest(),true);assert.equal(await attest(),true);
 assert.equal(await attest(second,'test',second,secondAccount),false);
 await db.exec('reset role');
 await db.query('insert into soldkicks_preview_open_seller.roster(profile_id,enabled) values($1,true)',[second]);
 await db.exec('set role service_role');
 assert.equal(await attest(second,'test',second,account),false);
 assert.equal(await attest(second,'test',second,secondAccount),true);
 await db.exec('reset role');
 assert.equal((await db.query('select stripe_account_id from '+schema+'.soldkicks_live_direct_seller_pilot')).rows[0].stripe_account_id,account);
 await assert.rejects(db.query('update '+schema+".soldkicks_live_direct_seller_pilot set stripe_account_id='acct_WrongRebind'"),/immutable/);
 assert.deepEqual((await db.query('select stripe_account_id,stripe_preview_account_id from public.marketplace_profiles')).rows,
  [{stripe_account_id:null,stripe_preview_account_id:account},{stripe_account_id:null,stripe_preview_account_id:null}]);
});
