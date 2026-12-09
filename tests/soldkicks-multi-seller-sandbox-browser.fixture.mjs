import assert from 'node:assert/strict';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {composeMultiSellerAuctionSandbox} from '../scripts/soldkicks-compose-multi-seller-auction-sandbox.mjs';
import {buildMultiSellerSandboxBrowser} from '../src/lib/soldkicks-multi-seller-auction-sandbox-browser.mjs';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [sellerA,sellerB,buyerA,buyerB,extra,roomA,roomB,lotA,lotB]=Array.from({length:9},(_,i)=>uid(i+1));
const [accountA,accountB]=['acct_IsolatedSellerAlpha','acct_IsolatedSellerBeta'];
const host='soldkicks-1234abcde-extra-a4a9.vercel.app',origin='https://'+host,path='/api/live/direct-auction-sandbox/room';
const s='soldkicks_auction_multi_test';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-open-seller-auctions',VERCEL_URL:host,
 VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),NEXT_PUBLIC_APP_URL:'https://soldkicks.com',STRIPE_MODE:'test',
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX:'enabled',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER:'rehearsal',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:'acct_1UhOA1LgC2aFSiLC',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:('rk_test_'+ 'x'.repeat(24))};

test('actual Sandbox browser transport addresses two exact merchants and enrolled actors in isolated PostgreSQL',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec("create role anon;create role authenticated;create role service_role;"+
  "create table public.orders(sentinel text);insert into public.orders values('untouched');"+
  "set soldkicks.multi_seller_sandbox_install_scope='uorfkmptxsgwdkezacyc:stripe-test:multi-seller-auctions-v1';"+
  "set soldkicks.multi_seller_sandbox_origin='"+origin+"';");
 await db.exec(composeMultiSellerAuctionSandbox());
 const call=async(n,...args)=>(await db.query('select public.'+n+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 for(const id of [sellerA,sellerB,buyerA,buyerB,extra])await db.query('insert into '+s+'.marketplace_profiles(id) values($1)',[id]);
 for(const [id,account,room,lot] of [[sellerA,accountA,roomA,lotA],[sellerB,accountB,roomB,lotB]]){
   await db.query('insert into '+s+".soldkicks_live_direct_seller_pilot(profile_id,consent_version,stripe_account_id) values($1,'soldkicks-live-direct-onboarding-v1',$2)",[id,account]);
   await db.query('insert into '+s+".live_streams(id,seller_id,status) values($1,$2,'preparing')",[room,id]);
   await db.query('insert into '+s+".sneaker_listings(id,seller_id,listing_type,status,photo_urls,price_cents,brand,model_name) values($1,$2,'live_auction','queued',array['fixture.webp'],500,'Synthetic','Sneaker')",[lot,id]);
   assert.equal((await call(s+'_pilot_host','open_broadcast',id,account,room,null,null,null,buyerA,buyerB)).state,'live');
 }
 const allow=new Set([s+'_browser_actor',s+'_browser_draft']);
 const rpc=async(n,a)=>{assert.ok(allow.has(n));return call(n,...Object.values(a));};
 const actor=(id,options={})=>buildMultiSellerSandboxBrowser({env,viewer:async()=>({id,emailVerified:true,isAnonymous:false}),rpc,...options});
 const get=(a,room)=>a.handle(new Request(origin+path+'?roomId='+room));
 const post=(a,body,host=origin)=>a.handle(new Request(origin+path,{method:'POST',
  headers:{Origin:host,'Content-Type':'application/json'},body:JSON.stringify(body)}));
 const a=actor(sellerA),b=actor(sellerB),reader=actor(buyerA);
 await db.exec('set role authenticated');
 await assert.rejects(call(s+'_browser_actor',env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM,origin,roomA,sellerA),/permission denied/);
 await db.exec('reset role; set role service_role');
 const idle=(await (await get(a,roomA)).json());
 assert.equal(idle.role,'seller');assert.deepEqual(idle.lots.map(x=>x.id),[lotA]);
 assert.deepEqual((await (await get(b,roomB)).json()).lots.map(x=>x.id),[lotB]);
 assert.equal((await get(a,roomB)).status,404);
 assert.equal((await get(actor(extra),roomA)).status,404);
 assert.equal((await post(reader,{action:'prepare',roomId:roomA,listingId:lotA,openingCents:1400})).status,404);
 assert.equal((await post(a,{action:'prepare',roomId:roomA,listingId:lotB,openingCents:1400})).status,404);
 assert.equal((await post(a,{action:'prepare',roomId:roomA,listingId:lotA,openingCents:1400,sellerAccount:accountB})).status,404);
 assert.equal((await post(a,{action:'prepare',roomId:roomA,listingId:lotA,openingCents:1400},'https://else.invalid')).status,404);
 const opened=(await (await post(a,{action:'prepare',roomId:roomA,listingId:lotA,openingCents:1400})).json());
 assert.equal(opened.state,'preparing');
 const read=(await (await get(reader,roomA)).json());
 assert.equal(read.roundId,opened.roundId);assert.equal(read.role,'buyer');assert.equal(read.nextCents,1400);
 assert.equal(read.endsAt,null);assert.equal(read.canBid,false);assert.deepEqual(read.lots,[]);
 assert.doesNotMatch(JSON.stringify(read),/acct_|cus_|pm_|buyerId|sellerId/);
 assert.equal((await post(a,{action:'start',roomId:roomA,roundId:opened.roundId})).status,404);
 assert.equal((await post(b,{action:'cancel',roomId:roomA,roundId:opened.roundId})).status,404);
 assert.equal((await post(a,{action:'cancel',roomId:roomA,roundId:opened.roundId})).status,200);
 assert.equal((await (await get(reader,roomA)).json()).state,'idle');
 assert.equal((await get(actor(sellerA,{env:{...env,VERCEL_ENV:'production'}}),roomA)).status,404);
 const paymentEnv={...env,SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS:'rehearsal'};
 const customers=new Map(),sessions=new Map(),holds=new Map();let seq=0;
 const fixtureAccount={type:'standard',country:'US',charges_enabled:true,payouts_enabled:true,details_submitted:true,
   capabilities:{card_payments:'active',transfers:'active'},controller:{stripe_dashboard:{type:'full'},fees:{payer:'account'},
     losses:{payments:'stripe'},requirement_collection:'stripe'},
   requirements:{disabled_reason:null,currently_due:[],past_due:[],pending_verification:[]}};
 const stripe={
   accounts:{retrieve:async x=>x?{...fixtureAccount,id:x,metadata:{profile_id:x===accountA?sellerA:sellerB,soldkicks_direct_scope:'soldkicks_live_direct_marketplace_v1'}}:({id:paymentEnv.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM})},
   customers:{create:async (p,o)=>{const x={id:'cus_TestCustomer'+(++seq),livemode:false,metadata:p.metadata};
     customers.set(x.id,{data:x,account:o.stripeAccount});return x;},
     retrieve:async (x,_p,o)=>{assert.equal(customers.get(x).account,o.stripeAccount);return customers.get(x).data;}},
   checkout:{sessions:{create:async (p,o)=>{const id='cs_test_AuctionFixture'+(++seq);
     assert.equal(o.stripeAccount,accountA);assert.match(p.success_url,/direct-auction-sandbox.*auctionCard=complete/);
     const x={...p,id,url:'https://checkout.stripe.com/c/pay/'+id,livemode:false,status:'open'};sessions.set(id,x);return x;},
     retrieve:async (x,_p,o)=>{assert.equal(o.stripeAccount,accountA);return sessions.get(x);}}},
   paymentMethods:{retrieve:async (x,_p,o)=>{assert.equal(o.stripeAccount,accountA);
     return [...sessions.values()].map(v=>v.setup_intent?.payment_method).find(v=>v?.id===x);}},
   paymentIntents:{
     create:async (p,o)=>{assert.equal(o.stripeAccount,accountA);assert.equal(p.amount,1000);assert.equal(p.capture_method,'manual');
       const id='pi_Verify'+(++seq),x={...p,id,livemode:false,status:'requires_capture',amount_received:0,amount_capturable:1000,
       latest_charge:{id:'ch_Verify'+seq,object:'charge',livemode:false,payment_intent:id,amount:1000,currency:'usd',
        captured:false,amount_captured:0,status:'succeeded',payment_method_details:{type:'card'}}};holds.set(id,x);return x;},
     retrieve:async (id,_p,o)=>{assert.equal(o.stripeAccount,accountA);return holds.get(id);},
     cancel:async (id,_p,o)=>{assert.equal(o.stripeAccount,accountA);await new Promise(r=>setTimeout(r,3));
       Object.assign(holds.get(id),{status:'canceled',amount_capturable:0});return holds.get(id);}},
 };
 const payRpc=async(n,a)=>(await db.query('select public.'+n+'('+Object.keys(a).map((k,i)=>k+'=>$'+(i+1)).join(',')+') as v',Object.values(a))).rows[0].v;
 const payActor=uid=>actor(uid,{env:paymentEnv,makeStripe:()=>stripe,rpc:payRpc});
 const hostPay=payActor(sellerA);
 const prepared=await (await post(hostPay,{action:'prepare',roomId:roomA,listingId:lotA,openingCents:1400})).json();
 assert.equal(prepared.state,'preparing');
 const ids={roomId:roomA,roundId:prepared.roundId};
 assert.equal((await (await post(hostPay,{...ids,action:'start'})).json()).state,'awaiting_buyers');
 assert.equal((await post(payActor(sellerB),{...ids,action:'start'})).status,404);
 assert.equal((await post(payActor(buyerA),{...ids,roundId:roomB,action:'setup',consentVersion:'soldkicks-direct-auction-card-v1'})).status,404);
 for(const [idx,id] of [buyerA,buyerB].entries()){
   const who=payActor(id);
   const f=await (await post(who,{...ids,action:'setup',consentVersion:'soldkicks-direct-auction-card-v1'})).json();
   assert.equal(f.state,'setup');assert.match(f.url,/^https:\/\/checkout.stripe.com/);
   const session=sessions.get(f.url.split('/').at(-1));const pm='pm_TestFixture'+idx;
   Object.assign(session,{status:'complete',setup_intent:{id:'seti_TestFixture'+idx,livemode:false,usage:'off_session',status:'succeeded',
     customer:session.customer,metadata:session.metadata,payment_method:{id:pm,livemode:false,type:'card',customer:session.customer}}});
   assert.equal((await (await post(who,{...ids,action:'verify'})).json()).state,'ready');
   const address={name:'Synthetic Buyer',address:{country:'US',line1:'123 Test Street',city:'Test City',state:'NY',postal_code:'10001'}};
   assert.equal((await (await post(who,{...ids,action:'shipping',address})).json()).state,'saved');
   const read=await (await get(who,roomA)).json();assert.equal(read.readyToBid,true);
   assert.doesNotMatch(JSON.stringify(read),/acct_|cus_|pm_|Test Street/);
 }
 assert.equal((await (await post(hostPay,{...ids,action:'start'})).json()).state,'open');
 const bid={...ids,action:'bid',bidId:uid(333),amountCents:1400};
 const first=await post(payActor(buyerA),bid);assert.equal((await first.json()).state,'accepted');
 assert.equal((await (await post(payActor(buyerA),bid)).json()).state,'accepted');
 assert.equal(holds.size,0);
 await db.exec('reset role');
 assert.equal((await db.query('select count(*)::int n from '+s+'.due_rounds')).rows[0].n,1);
 // Model the reviewed bid as a reservation without terminal Stripe evidence.
 const expired=uid(999);
 await db.query(`insert into ${s}.host_preparations(round_id,room_id,listing_id,seller_id,seller_account,
   buyer_a,buyer_b,opening_cents,state,created_at,prepare_until)
   values($1,$2,$3,$4,$5,$6,$7,2000,'published',clock_timestamp()-interval '6 minutes',clock_timestamp()+interval '5 minutes')`,
   [expired,roomB,lotB,sellerB,accountB,buyerA,buyerB]);
 // Seed an already expired historical round without replaying its original start.
 await db.exec(`alter table ${s}.due_rounds disable trigger soldkicks_direct_auction_round_shipping_guard`);
 await db.query(`insert into ${s}.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,opened_at,closes_at,opening_cents,increment_cents)
   values($1,$2,$3,$4,$5,clock_timestamp()-interval '5 minutes',clock_timestamp()-interval '1 minute',2000,100)`,
   [expired,roomB,lotB,sellerB,accountB]);
 await db.exec(`alter table ${s}.due_rounds enable trigger soldkicks_direct_auction_round_shipping_guard`);
 await db.query(`update ${s}.sneaker_listings l set status='active',stream_id=r.room_id,ends_at=r.closes_at,
   live_round_started_at=r.opened_at from ${s}.due_rounds r where r.round_id=$1 and l.id=r.listing_id`,[expired]);
 await db.query(`update ${s}.live_streams set pinned_listing_id=$1 where id=$2`,[lotB,roomB]);
 await db.query(`insert into ${s}.entry_attempts(round_id,buyer_id,consent_id,seller_account,stripe_customer,stripe_method,started_at,replay_until)
   values($1,$2,$3,$4,'cus_TestUnresolved','pm_TestUnresolved',clock_timestamp()-interval '3 minutes',clock_timestamp()+interval '1 day')`,
   [expired,buyerB,uid(1000),accountB]);
 const ticks=[];
 const invited=actor(buyerB,{env:paymentEnv,makeStripe:()=>stripe,rpc:payRpc,
   settleDueRound:async(room,round)=>{ticks.push([room,round]);return true;}});
 assert.equal((await post(invited,{action:'settle_due',roomId:roomB,roundId:ids.roundId})).status,404);
 assert.equal((await post(invited,{action:'settle_due',...ids})).status,404);
 assert.equal((await post(invited,{action:'settle_due',roomId:roomB,roundId:expired})).status,200);
 assert.deepEqual(ticks,[[roomB,expired]]);
 const close={action:'close_empty',roomId:roomB,roundId:expired};
 assert.equal((await post(payActor(buyerB),close)).status,404);
 assert.equal((await post(hostPay,{...ids,action:'close_empty'})).status,404);
 for(let retry=0;retry<2;retry++){
   const result=await post(payActor(sellerB),close);
   assert.equal(result.status,200);
   assert.equal((await result.json()).state,'closed_entry_review');
 }
 assert.equal((await (await get(payActor(buyerB),roomB)).json()).state,'closed');
 assert.equal((await db.query(`select pinned_listing_id from ${s}.live_streams where id=$1`,[roomB])).rows[0].pinned_listing_id,lotB);
 assert.equal((await db.query(`select count(*)::int as n from ${s}.entry_attempts where round_id=$1`,[expired])).rows[0].n,1);
 assert.deepEqual((await db.query('select * from public.orders')).rows,[{sentinel:'untouched'}]);
});
