import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const room=uid(1),seller=uid(2),buyerA=uid(3),buyerB=uid(4),notInvited=uid(5),item=uid(6),wrongItem=uid(7);
const account='acct_SeparatePilot';
const files=name=>readFile(new URL(name,import.meta.url),'utf8');

test('actor view discloses only own readiness, while trusted host ready count requires both card and shipping',async t=>{
 const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
 const db=new PGlite(); t.after(()=>db.close());
 await db.exec(await files('./due-round-739ccdf-schema-fixture.sql'));
 await db.exec(`create table public.marketplace_profiles(id uuid primary key,stripe_account_id text,seller_verified bool default false);
   create table public.live_streams(id uuid primary key,seller_id uuid not null,status text not null,
     pinned_listing_id uuid,moderation_ended_at timestamptz);
   create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text,status text,stream_id uuid,
     is_official bool,is_dropship bool,product_category text,moderated_at timestamptz,live_moderated_at timestamptz,photo_urls text[],
     ends_at timestamptz,live_round_started_at timestamptz,live_auto_payment bool,price_cents int,model_name text,brand text,us_size numeric,size_system text);
   create table public.orders(id uuid primary key,listing_id uuid,buyer_id uuid,seller_id uuid,
     amount_cents int,fee_cents int,stripe_account_id text,checkout_expires_at timestamptz,
     status text,shipping jsonb,checkout_buyer_name text,payment_livemode bool,is_official bool,is_dropship bool,
     stripe_payment_intent_id text,stripe_session_id text,sneaker_title text,sneaker_size numeric,sneaker_size_system text,sneaker_photo text);
   create table public.live_bid_holds(listing_id uuid,released_at timestamptz);
   create table public.fixture_bans(id uuid primary key);
   create function public.ensure_marketplace_live_access(uuid) returns void language plpgsql as $$
     begin if exists(select 1 from public.fixture_bans where id=$1) then raise exception 'banned'; end if;end;$$;
   create function public.marketplace_user_trade_restricted(uuid) returns boolean language sql as $$ select exists(select 1 from public.fixture_bans where id=$1) $$;
   create function public.marketplace_account_is_banned(uuid) returns boolean language sql as $$ select exists(select 1 from public.fixture_bans where id=$1) $$;`);
 for(const name of ['soldkicks-live-direct-seller-pilot','soldkicks-live-direct-auction-due-round','soldkicks-live-direct-auction-pilot-host'])
   await db.exec(await files('../supabase/release-candidates/'+name+'.sql'));
 for(const name of ['buyer-setup','durable-settlement','order-handoff','stock-gate','buyer-shipping','actor-projection'])
   await db.exec(await files('../supabase/release-candidates/soldkicks-live-direct-auction-'+name+'.sql'));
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
 const v=async(actor,host=seller,acct=account)=>(await q(
   'select public.soldkicks_auction_read_actor_view($1,$2,$3,$4) v',[room,actor,host,acct]))[0].v;
 const address={name:'Private Label',address:{line1:'1 Fixture Lane',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
 const save=async(actor,r=first.roundId,acct=account,ship=address)=>(await q(
   'select public.soldkicks_auction_save_actor_shipping($1,$2,$3,$4,$5,$6) v',[room,r,actor,seller,acct,ship]))[0].v;
 assert.equal(await v(notInvited),null);assert.equal(await v(buyerA,seller,'acct_OtherSeller'),null);
 assert.equal(await v(buyerA,notInvited),null);
 assert.equal((await v(seller)).readyCount,0);
 assert.equal((await v(seller)).canBid,false);
 assert.equal((await v(buyerA)).canBid,true);
 assert.equal(await save(buyerA),false); // Card not confirmed.
 assert.equal(await save(seller),false);assert.equal(await save(notInvited),false);
 assert.equal(await ready(first.roundId,buyerA,1),true);
 assert.equal(await ready(first.roundId,buyerB,2),true);
 assert.equal((await v(buyerA)).cardReady,true);assert.equal((await v(buyerA)).readyToBid,false);
 assert.equal((await v(seller)).readyCount,0);
 assert.equal(await save(buyerA,uid(123)),false);
 assert.equal(await save(buyerA,first.roundId,'acct_AnotherMerchant'),false);
 await db.exec('set role authenticated');
 await assert.rejects(v(buyerA),/permission denied/);await assert.rejects(save(buyerA),/permission denied/);
 await db.exec('reset role; set role service_role');
 await assert.rejects(q('select shipping from soldkicks_auction_direct.buyer_shipping_evidence'),/permission denied/);
 assert.equal(await save(buyerA),true);
 assert.equal((await v(buyerA)).readyToBid,true);
 assert.equal((await v(buyerB)).readyToBid,false);
 assert.equal((await v(seller)).readyCount,1);
 await db.exec('reset role');
 assert.equal((await call('status')).readyCount,1);
 assert.equal((await call('start',{round:first.roundId})).state,'awaiting_buyers');
 assert.equal(await save(buyerB),true);
 await q("update soldkicks_auction_direct.buyer_setup_consent set payment_method_id='pm_Fixture1' where round_id=$1 and buyer_id=$2",[first.roundId,buyerB]);
 assert.equal((await v(buyerA)).cardReady,false);
 assert.equal((await v(seller)).readyCount,0);
 await q("update soldkicks_auction_direct.buyer_setup_consent set payment_method_id='pm_Fixture2' where round_id=$1 and buyer_id=$2",[first.roundId,buyerB]);
 await q('insert into public.fixture_bans values($1)',[buyerB]);
 assert.equal(await v(buyerB),null);assert.equal(await save(buyerB),false);
 assert.equal((await v(seller)).readyCount,1);
 await q('delete from public.fixture_bans where id=$1',[buyerB]);
 assert.equal((await v(seller)).readyCount,2);
 await db.exec('create function soldkicks_auction_direct.host_legacy_fences_ready() returns boolean language sql as $$select true$$');
 const start=await call('start',{round:first.roundId});
 assert.equal(start.state,'open');
 const buyerView=await v(buyerA), hostView=await v(seller);
 assert.deepEqual(Object.keys(buyerView).sort(),['roomId','roundId','state','serverNow','startsAt','endsAt','nextCents',
   'cardReady','shippingReady','canBid','readyToBid'].sort());
 assert.equal(buyerView.state,'open');assert.equal(buyerView.nextCents,1725);
 assert.equal(Date.parse(buyerView.endsAt)-Date.parse(buyerView.startsAt),300_000);
 assert.equal(buyerView.readyToBid,true);
 assert.ok(!('cardReady' in hostView)&&!('shippingReady' in hostView));
 assert.doesNotMatch(JSON.stringify([buyerView,hostView]),/Private Label|Fixture Lane|acct_|pm_|cus_|consent/i);
 assert.equal(await save(buyerA),false);
 await q('update public.live_streams set moderation_ended_at=clock_timestamp() where id=$1',[room]);
 assert.equal(await v(seller),null);
});
