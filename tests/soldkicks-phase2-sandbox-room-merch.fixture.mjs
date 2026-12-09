import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {composeMultiSellerAuctionSandbox} from '../scripts/soldkicks-compose-multi-seller-auction-sandbox.mjs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const migration=read('../supabase/release-candidates/auction-multi-seller-sandbox/105-live-room-merch-presentation.sql');
const origin='https://soldkicks-abcdefgh-extra-a4a9.vercel.app';
const host='19ea7346-52ca-45c4-a575-f898fd04ed5d', sellerAccount='acct_1Ujk8ALgC2nAxcaz';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [room,otherRoom,other,queue,fixed]=[1,2,3,4,5].map(id);
const installScope='uorfkmptxsgwdkezacyc:room-merch-presentation-only-v1';

test('Sandbox merch preview projects only its exact fixture; isolation and no-payment gates fail closed',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(read('./fixtures/soldkicks-auction-production/baseline.sql'));
 await db.exec(read('./fixtures/soldkicks-auction-production/production-triggers.sql'));
 await db.exec(`create schema soldkicks_auction_preview;
   set soldkicks.multi_seller_sandbox_install_scope='uorfkmptxsgwdkezacyc:stripe-test:multi-seller-auctions-v1';
   set soldkicks.multi_seller_sandbox_origin='${origin}';`);
 await db.exec(composeMultiSellerAuctionSandbox());
 await db.query("insert into public.marketplace_profiles(id,username) values($1,'host-fixture'),($2,'other-fixture')",[host,other]);
 await db.query("insert into public.live_streams(id,seller_id,title) values($1,$2,'Merch fixture'),($3,$4,'Unrelated public room')",[room,host,otherRoom,other]);
 await db.query('insert into soldkicks_auction_multi_test.historical_seller_attestation(profile_id,account_id) values($1,$2)',[host,sellerAccount]);
 await assert.rejects(db.exec(migration),/Not the approved isolated/);
 await db.exec(`rollback; set soldkicks.merch_sandbox_install_scope='${installScope}'; set soldkicks.merch_sandbox_room='${room}';
  set soldkicks.merch_sandbox_origin='https://soldkicks-incorrect-extra-a4a9.vercel.app';`);
 await assert.rejects(db.exec(migration),/Not the approved isolated/);
 await db.exec(`rollback; set soldkicks.merch_sandbox_origin='${origin}'; create schema soldkicks_auction_direct;`);
 await assert.rejects(db.exec(migration),/Not the approved isolated/);
 await db.exec('rollback; drop schema soldkicks_auction_direct;');
 await db.exec(migration);

 for(const [item,kind,model] of [[queue,'live_auction','Queue pair'],[fixed,'buy_now','Pinned pair']]){
   await db.query(`insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,size_system,photo_urls,
    listing_type,status,price_cents,retail_price_cents,condition) values($1,$2,'Fixture',$3,44,'EU',array['https://example.test/photo.webp'],$4,$5,3500,9000,'VNDS')`,
    [item,host,model,kind,kind==='buy_now'?'active':'queued']);
 }
 const rpc=async(n,...args)=>(await db.query('select public.soldkicks_live_room_merch_'+n+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') v',args)).rows[0].v;
 assert.equal(await rpc('sandbox_attest',room,origin),true);
 assert.equal(await rpc('sandbox_attest',room,'https://soldkicks.com'),false);
 assert.equal(await rpc('sandbox_attest',otherRoom,origin),false);
 assert.equal(await rpc('read',room,null),null);
 assert.equal((await rpc('read',room,host)).presentationOnly,true);
 assert.equal(await rpc('write',room,other,'queue',[queue]),false);
 assert.equal(await rpc('write',otherRoom,other,'queue',[]),false);
 assert.equal(await rpc('write',room,host,'queue',[queue]),true);
 assert.equal(await rpc('write',room,host,'buy_now',[fixed]),true);
 await db.query("update public.live_streams set status='live' where id=$1",[room]);
 const card=await rpc('read',room,null);
 assert.equal(card.presentationOnly,true);
 assert.equal(card.queueOptions,null);
 assert.deepEqual(card.queue.map(x=>x.id),[queue]);
 assert.equal(card.buyNow.id,fixed);
 // Check installed isolated writer primitives, not any production mirror.
 await db.query('insert into soldkicks_auction_multi_test.live_bid_holds(id,listing_id) values($1,$2)',[id(20),queue]);
 assert.equal((await rpc('read',room,null)).queue.length,0);
 assert.equal(await rpc('write',room,host,'queue',[queue]),false);
 await db.query('update soldkicks_auction_multi_test.live_bid_holds set released_at=now() where id=$1',[id(20)]);
 assert.equal((await rpc('read',room,null)).queue.length,1);
 await db.query("insert into soldkicks_auction_multi_test.orders(listing_id,buyer_id,seller_id,payment_livemode,is_official,is_dropship) values($1,$2,$3,false,false,false)",[fixed,other,host]);
 assert.equal((await rpc('read',room,null)).buyNow,null);
 await db.exec('set role authenticated');
 await assert.rejects(rpc('write',room,host,'queue',[]),/permission denied/);
 await db.exec('reset role');
 await db.query("update public.live_streams set status='ended' where id=$1",[room]);
 assert.equal(await rpc('sandbox_attest',room,origin),false);
 assert.equal(await rpc('read',room,null),null);
 assert.equal(await rpc('write',room,host,'buy_now',[]),false);
});
