import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildAuctionSettlementStore} from '../src/lib/soldkicks-live-direct-auction-settlement-store.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const fixture=name=>readFile(new URL(name,import.meta.url),'utf8');
const sql=name=>fixture('../supabase/release-candidates/soldkicks-live-direct-auction-'+name+'.sql');

test('canonical room excludes legacy writes without altering fixed-price or Official checkout',async t=>{
  const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(await fixture('./due-round-739ccdf-schema-fixture.sql'));
  await db.exec(`create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text,
    status text,is_official boolean,is_dropship boolean,model_name text,brand text,us_size numeric,size_system text,photo_urls text[]);
    create table public.orders(
      id uuid primary key default gen_random_uuid(), listing_id uuid references public.sneaker_listings,
      buyer_id uuid not null,seller_id uuid not null,amount_cents int,fee_cents int,stripe_account_id text,
      checkout_expires_at timestamptz,status text,shipping jsonb,checkout_buyer_name text,payment_livemode boolean,
      is_official boolean,is_dropship boolean,stripe_payment_intent_id text unique,stripe_session_id text,
      sneaker_title text,sneaker_size numeric,sneaker_size_system text,sneaker_photo text);
    create unique index one_independent_order on public.orders(listing_id)
      where not is_official and status in ('pending','paid','awaiting_shipment','shipped','delivered');`);
  await db.exec(await sql('due-round'));await db.exec(await sql('durable-settlement'));
  await db.exec(await sql('order-handoff'));
  await db.exec("create table public.live_streams(id uuid primary key,seller_id uuid,status text,pinned_listing_id uuid);");
  await db.exec("alter table public.sneaker_listings add column moderated_at timestamptz, add column live_moderated_at timestamptz;create table public.live_bid_holds(id uuid primary key,listing_id uuid,released_at timestamptz);");
  await db.exec(await sql('stock-gate'));
  await db.exec('create table public.bids(id uuid primary key,listing_id uuid,bidder_id uuid,amount_cents int);');
  await db.exec(await sql('legacy-fence'));
  const room=id(1),round=id(2),seller=id(3),buyer=id(4),canonical=id(5),fixed=id(6),official=id(7);
  const ready=async()=>(await db.query('select soldkicks_auction_direct.host_legacy_fences_ready() as ok')).rows[0].ok;
  assert.equal(await ready(),true);
  await db.exec('alter table public.bids disable trigger canonical_fence_legacy_bid');
  assert.equal(await ready(),false);
  await db.exec('alter table public.bids enable trigger canonical_fence_legacy_bid');
  assert.equal(await ready(),true);
  for(const [listing,type,isOfficial] of [[canonical,'live_auction',false],[fixed,'fixed_price',false],[official,'live_auction',true]]){
    await db.query("insert into public.sneaker_listings(id,seller_id,listing_type,status,is_official,is_dropship) values($1,$2,$3,'active',$4,false)",[listing,seller,type,isOfficial]);
  }
  await db.query("insert into soldkicks_auction_direct.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,opened_at,closes_at) values($1,$2,$3,$4,'acct_TestSeller',now()-interval '10 seconds',now()+interval '2 minutes')",[round,room,canonical,seller]);
  await assert.rejects(db.query('insert into public.bids values($1,$2,$3,1200)',[id(8),canonical,buyer]),/Use the auction room/);
  await assert.rejects(db.query('insert into public.live_bid_holds(id,listing_id) values($1,$2)',[id(9),canonical]),/Use the auction room/);
  const order=(listing,isOfficial)=>db.query("insert into public.orders(listing_id,buyer_id,seller_id,status,is_official) values($1,$2,$3,'pending',$4)",[listing,buyer,seller,isOfficial]);
  await assert.rejects(order(canonical,false),/handled by its auction room/);
  await order(fixed,false);await order(official,true);
  assert.deepEqual((await db.query('select listing_id,status from public.orders order by listing_id')).rows,
    [{listing_id:fixed,status:'pending'},{listing_id:official,status:'pending'}]);
  await db.query("update soldkicks_auction_direct.due_rounds set state='canceled' where round_id=$1",[round]);
  await order(canonical,false);
});
