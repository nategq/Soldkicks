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
 VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),NEXT_PUBLIC_APP_URL:origin,STRIPE_MODE:'test',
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
 await db.exec('reset role');
 assert.equal((await db.query('select count(*)::int n from '+s+'.due_rounds')).rows[0].n,0);
 assert.deepEqual((await db.query('select * from public.orders')).rows,[{sentinel:'untouched'}]);
});
