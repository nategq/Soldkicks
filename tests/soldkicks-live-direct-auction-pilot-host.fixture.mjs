import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createPilotAuctionHost} from '../src/lib/soldkicks-direct-auction-pilot-host.mjs';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const room=uid(1),seller=uid(2),buyerA=uid(3),buyerB=uid(4),notInvited=uid(5),item=uid(6),wrongItem=uid(7);
const account='acct_SeparatePilot';
const files=name=>readFile(new URL(name,import.meta.url),'utf8');

test('pilot broadcasts with no queued item and prepares without a clock; only matching fresh buyer proof can publish once',async t=>{
 const db=new PGlite(); t.after(()=>db.close());
 await db.exec(await files('./due-round-739ccdf-schema-fixture.sql'));
 await db.exec(`create table public.marketplace_profiles(id uuid primary key,stripe_account_id text,seller_verified bool default false);
   create table public.live_streams(id uuid primary key,seller_id uuid not null,status text not null,
     pinned_listing_id uuid,moderation_ended_at timestamptz);
   create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text,status text,stream_id uuid,
     is_official bool,is_dropship bool,product_category text,moderated_at timestamptz,live_moderated_at timestamptz,photo_urls text[],
     ends_at timestamptz,live_round_started_at timestamptz,live_auto_payment bool,price_cents int);
   create table public.orders(id uuid,listing_id uuid);
   create table public.live_bid_holds(listing_id uuid,released_at timestamptz);
   create table public.fixture_bans(id uuid primary key);
   create function public.ensure_marketplace_live_access(uuid) returns void language plpgsql as $$
     begin if exists(select 1 from public.fixture_bans where id=$1) then raise exception 'banned'; end if;end;$$;
   create function public.marketplace_user_trade_restricted(uuid) returns boolean language sql as $$ select exists(select 1 from public.fixture_bans where id=$1) $$;
   create function public.marketplace_account_is_banned(uuid) returns boolean language sql as $$ select exists(select 1 from public.fixture_bans where id=$1) $$;`);
 for(const name of ['soldkicks-live-direct-seller-pilot','soldkicks-live-direct-auction-due-round','soldkicks-live-direct-auction-pilot-host'])
   await db.exec(await files('../supabase/release-candidates/'+name+'.sql'));
 await db.exec(await files('../supabase/release-candidates/soldkicks-live-direct-auction-buyer-setup.sql'));
 const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
 const call=async(op,extra={})=>(await q('select public.soldkicks_auction_pilot_host($1,$2,$3,$4,$5,$6,$7,$8,$9) as v',
   [op,extra.actor??seller,extra.account??account,extra.room??room,extra.round??null,extra.item??null,extra.opening??null,
     extra.a??null,extra.b??null]))[0].v;
 for(const actor of [seller,buyerA,buyerB,notInvited])await q('insert into marketplace_profiles(id) values($1)',[actor]);
 await q("insert into public.live_streams(id,seller_id,status) values($1,$2,'preparing')",[room,seller]);
 assert.equal((await call('open_broadcast',{a:buyerA,b:buyerB})).state,'unavailable');
 await q("insert into public.soldkicks_live_direct_seller_pilot(profile_id,consent_version,stripe_account_id) values($1,'soldkicks-live-direct-onboarding-v1',$2)",[seller,account]);
 assert.equal((await call('open_broadcast',{a:buyerA,b:buyerB,account:'acct_WrongSeller'})).state,'unavailable');
 assert.equal((await call('open_broadcast',{a:buyerA,b:buyerB})).state,'live');
 assert.deepEqual((await q('select seller_verified, stripe_account_id from marketplace_profiles where id=$1',[seller]))[0],
   {seller_verified:false,stripe_account_id:null});
 assert.equal((await q('select pinned_listing_id from live_streams where id=$1',[room]))[0].pinned_listing_id,null);
 for(const [id,owner] of [[item,seller],[wrongItem,notInvited]])await q(`insert into public.sneaker_listings(id,seller_id,listing_type,
   status,is_official,is_dropship,product_category,photo_urls,price_cents) values($1,$2,'live_auction','queued',false,false,'sneakers',array['shoe.webp'],500)`,[id,owner]);
 assert.equal((await call('prepare',{item:wrongItem,opening:1200})).state,'unavailable');
 const first=await call('prepare',{item,opening:1725});
 assert.equal(first.state,'preparing');
 assert.deepEqual(await call('prepare',{item,opening:1725}),first);
 assert.equal((await call('prepare',{item,opening:1800})).state,'existing_preparation');
 assert.equal((await q('select status,price_cents,ends_at from sneaker_listings where id=$1',[item]))[0].ends_at,null);
 assert.equal((await q('select count(*)::int n from soldkicks_auction_direct.due_rounds'))[0].n,0);
 const ready=async(r,b,n)=>{
   const x=(await q(`select public.soldkicks_auction_reserve_buyer_setup($1,$2,$3,$4,'soldkicks-direct-auction-card-v1') as v`,
     [room,r,b,'cus_Fixture'+n]))[0].v;
   if(!x)return false;
   const session='cs_live_Fixture'+n;
   const bound=(await q('select public.soldkicks_auction_bind_buyer_setup($1,$2,$3,$4,$5) as v',
     [room,r,b,x.consentId,session]))[0].v;
   assert.equal(bound,true);
   return (await q('select public.soldkicks_auction_mark_buyer_setup_ready($1,$2,$3,$4,$5,$6,$7) as v',
     [room,r,b,x.consentId,session,'seti_Fixture'+n,'pm_Fixture'+n]))[0].v;
 };
 assert.deepEqual(await call('status'),{state:'preparing',roomId:room,roundId:first.roundId,
   listingId:item,openingBidCents:1725,readyCount:0,requiredCount:2});
 assert.equal(await ready(first.roundId,notInvited,9),false);assert.equal(await ready(first.roundId,buyerA,1),true);
 assert.equal((await call('status')).readyCount,1);
 assert.equal((await call('start',{round:first.roundId})).state,'awaiting_buyers');
 assert.equal(await ready(first.roundId,buyerB,2),true);
 await q("update soldkicks_auction_direct.buyer_setup_consent set account_id='acct_OtherSeller' where round_id=$1 and buyer_id=$2",[first.roundId,buyerB]);
 assert.equal((await call('start',{round:first.roundId})).state,'awaiting_buyers');
 assert.equal((await call('cancel',{round:first.roundId})).state,'canceled');
 assert.equal((await q('select status from sneaker_listings where id=$1',[item]))[0].status,'queued');

 const second=await call('prepare',{item,opening:1835});
 await ready(second.roundId,buyerA,4);await ready(second.roundId,buyerB,5);
 assert.equal((await call('status')).readyCount,2);
 await q("update soldkicks_auction_direct.buyer_setup_consent set customer_id='cus_Fixture4' where round_id=$1 and buyer_id=$2",[second.roundId,buyerB]);
 assert.equal((await call('start',{round:second.roundId})).state,'awaiting_buyers');
 await q("update soldkicks_auction_direct.buyer_setup_consent set customer_id='cus_Fixture5' where round_id=$1 and buyer_id=$2",[second.roundId,buyerB]);
 assert.equal((await call('start',{round:second.roundId})).state,'unavailable'); // Missing legacy fences.
 await db.exec('create function soldkicks_auction_direct.host_legacy_fences_ready() returns boolean language sql as $$select true$$');
 // The synthetic stub above proves fail-closed prerequisite wiring only.
 await q('insert into public.fixture_bans values($1)',[buyerB]);
 assert.equal((await call('start',{round:second.roundId})).state,'awaiting_buyers');
 await q('delete from public.fixture_bans where id=$1',[buyerB]);
 const live=await call('start',{round:second.roundId});
 assert.equal(live.state,'open');assert.deepEqual(await call('start',{round:second.roundId}),live);
 assert.equal(Date.parse(live.closesAt)-Date.parse(live.openedAt),300000);
 assert.deepEqual(await q('select listing_id,opening_cents,increment_cents from soldkicks_auction_direct.due_rounds'),
   [{listing_id:item,opening_cents:1835,increment_cents:100}]);
 assert.equal((await q('select pinned_listing_id from live_streams where id=$1',[room]))[0].pinned_listing_id,item);
 assert.equal((await call('cancel',{round:second.roundId})).state,'auction_in_progress');
 assert.equal((await call('end_broadcast')).state,'auction_in_progress');
 await db.exec('set role authenticated');
 await assert.rejects(call('end_broadcast'),/permission denied/);
 await db.exec('reset role');
 // Separate paused room can clean a preparation without leaving inventory pinned.
 const room2=uid(30),item2=uid(31);
 await q("insert into public.live_streams(id,seller_id,status) values($1,$2,'preparing')",[room2,seller]);
 await q(`insert into public.sneaker_listings(id,seller_id,listing_type,status,is_official,is_dropship,product_category,photo_urls)
   values($1,$2,'live_auction','queued',false,false,'sneakers',array['shoe.webp'])`,[item2,seller]);
 await call('open_broadcast',{room:room2,a:buyerA,b:buyerB});
 const pending=await call('prepare',{room:room2,item:item2,opening:900});
 assert.equal((await call('end_broadcast',{room:room2})).state,'ended');
 assert.equal((await q('select state from soldkicks_auction_direct.host_preparations where round_id=$1',[pending.roundId]))[0].state,'canceled');
 assert.equal((await q('select status from sneaker_listings where id=$1',[item2]))[0].status,'queued');
});

test('unwired host adapter derives identities only from trusted binding and redacts service output',async()=>{
 let reached=0;
 const ports={mode:'isolated-fixture',authenticatedBoundPilot:async()=>({emailVerified:true,actorId:seller,
   sellerAccount:account,invitedBuyerA:buyerA,invitedBuyerB:buyerB}),serviceRpc:async(name,args)=>{
   reached++;assert.equal(name,'soldkicks_auction_pilot_host');assert.equal(args.p_actor,seller);
   assert.equal(args.p_account,account);assert.equal(args.p_opening,1725);assert.equal(args.p_buyer_a,null);
   return {state:'preparing',roundId:uid(11),sellerAccount:account,buyerIds:[buyerA,buyerB]};
 }};
 const body={roomId:room,listingId:item,openingBidCents:1725};
 assert.deepEqual(await createPilotAuctionHost({...ports,mode:'production'})('prepare',body),{state:'unavailable'});
 assert.deepEqual(await createPilotAuctionHost(ports)('prepare',{...body,actorId:notInvited}),{state:'unavailable'});
 assert.deepEqual(await createPilotAuctionHost(ports)('prepare',body),{state:'preparing',roundId:uid(11)});
 assert.equal(reached,1);
});
