import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const file=path=>readFile(new URL(path,import.meta.url),'utf8');
const sql=name=>file('../supabase/release-candidates/soldkicks-live-direct-auction-'+name+'.sql');
test('terminal proof frees exact paid room or explicitly returns zero-capture lot; never starts another round',async t=>{
 const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(await file('./due-round-739ccdf-schema-fixture.sql'));
 await db.exec(`create table public.live_streams(id uuid primary key,seller_id uuid,status text,pinned_listing_id uuid);
   create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text,
     status text,is_official boolean,is_dropship boolean,model_name text,brand text,us_size numeric,size_system text,photo_urls text[],
     moderated_at timestamptz,live_moderated_at timestamptz,stream_id uuid,ends_at timestamptz,live_round_started_at timestamptz,
     live_auto_payment boolean,high_bid_cents int,high_bidder_id uuid);
   create table public.orders(
     id uuid primary key default gen_random_uuid(), listing_id uuid references public.sneaker_listings,
     buyer_id uuid not null,seller_id uuid not null,amount_cents int,fee_cents int,stripe_account_id text,
     checkout_expires_at timestamptz,status text,shipping jsonb,checkout_buyer_name text,payment_livemode boolean,
     is_official boolean,is_dropship boolean,stripe_payment_intent_id text unique,stripe_session_id text,
     sneaker_title text,sneaker_size numeric,sneaker_size_system text,sneaker_photo text);
   create table public.live_bid_holds(id uuid primary key,listing_id uuid,released_at timestamptz);`);
 for(const m of ['due-round','durable-settlement','order-handoff','stock-gate','terminal-entry'])await db.exec(await sql(m));
 // Minimal synthetic host contract (agent's host migration is integrated separately).
 await db.exec(`create table soldkicks_auction_direct.host_preparations(round_id uuid primary key,room_id uuid,listing_id uuid,
   seller_id uuid,seller_account text,state text);`);
 await db.exec(await sql('terminal-release'));
 const seller=id(90),buyer=id(91),account='acct_FixtureSeller';
 const shipping={name:'Buyer',address:{line1:'1 Test Avenue',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
 const rpc=async(q,args)=>(await db.query(q,args)).rows[0].outcome;
 const release=r=>rpc('select public.soldkicks_auction_release_paid_room($1) outcome',[r]);
 const ready=(room,round,actor=seller)=>rpc('select public.soldkicks_auction_zero_capture_restart_ready($1,$2,$3) outcome',[room,round,actor]);
 const requeue=(room,round,actor=seller)=>rpc('select public.soldkicks_auction_requeue_zero_capture($1,$2,$3) outcome',[room,round,actor]);
 const count=async name=>(await db.query('select count(*)::int n from '+name)).rows[0].n;
 for(let i=1;i<=3;i++){
   const round=id(i),room=id(10+i),listing=id(20+i),claim=id(30+i),intent='pi_SyntheticIntent'+i;
   await db.query(`insert into soldkicks_auction_direct.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,opened_at,closes_at,state)
     values($1,$2,$3,$4,$5,now()-interval '10 s',now()-interval '1 s','claimed')`,[round,room,listing,seller,account]);
   await db.query("insert into public.live_streams values($1,$2,'live',$3)",[room,seller,listing]);
   await db.query(`insert into public.sneaker_listings(id,seller_id,listing_type,status,is_official,is_dropship,stream_id,ends_at,live_round_started_at,live_auto_payment)
    select listing_id,seller_id,'live_auction','active',false,false,room_id,closes_at,opened_at,false
    from soldkicks_auction_direct.due_rounds where round_id=$1`,[round]);
   await db.query("insert into soldkicks_auction_direct.host_preparations values($1,$2,$3,$4,$5,'published')",[round,room,listing,seller,account]);
   await db.query(`insert into soldkicks_auction_direct.claims(round_id,bid_id,claim_key,consent_id,buyer_id,seller_id,seller_account,amount_cents)
     values($1,$2,$3,$4,$5,$6,$7,1600)`,[round,id(40+i),claim,id(50+i),buyer,seller,account]);
   assert.equal(await rpc('select public.soldkicks_auction_seal_winner_shipping($1,$2,$3,$4,$5) outcome',
     [round,claim,buyer,id(50+i),shipping]),true);
   assert.equal(await rpc('select public.soldkicks_auction_reserve_provider_lane($1,$2,$3,$4,$5) outcome',
     [round,claim,'create','soldkicks-auction-v1-create-'+String(i).repeat(64),null]),true);
   assert.equal(await rpc('select public.soldkicks_auction_bind_provider_intent($1,$2,$3) outcome',[round,claim,intent]),true);
   if(i!==3)assert.equal(await rpc('select public.soldkicks_auction_consume_verified_terminal($1,$2,$3,$4,$5) outcome',
     [round,claim,'evt_SyntheticEvent'+i,intent,i===1?'paid_order':'zero_capture_relist']),'applied');
 }
 await db.exec('set role authenticated');
 await assert.rejects(release(id(1)),/permission denied/);
 await assert.rejects(requeue(id(12),id(2)),/permission denied/);
 await db.exec('reset role');
 await assert.rejects(db.query("update soldkicks_auction_direct.due_rounds set state='paid_terminal' where round_id=$1",[id(1)]),/cannot change/);
 await db.exec('set role service_role');
 assert.equal(await release(id(2)),'review');
 assert.equal(await release(id(1)),'applied');
 assert.equal(await release(id(1)),'duplicate');
 assert.equal(await rpc('select public.soldkicks_auction_consume_verified_terminal($1,$2,$3,$4,$5) outcome',
   [id(1),id(31),'evt_SyntheticEvent1','pi_SyntheticIntent1','paid_order']),'duplicate');
 assert.equal(await requeue(id(12),id(1)),'review');
 assert.equal(await requeue(id(12),id(2),buyer),'review');
 assert.equal(await requeue(id(13),id(3)),'review');
 assert.equal(await ready(id(12),id(2)),true);
 await db.exec('reset role');
 // A forced pin-clearing failure rolls back stock release, queue and history together.
 await db.query("alter table public.live_streams add constraint fixture_keeps_pin check(id<>$1 or pinned_listing_id is not null)".replace('$1',"'"+id(12)+"'"));
 await assert.rejects(requeue(id(12),id(2)),/check constraint/);
 assert.equal(await ready(id(12),id(2)),true);
 assert.equal(await count('soldkicks_auction_direct.terminal_releases'),1);
 assert.equal(await count('soldkicks_auction_direct.winner_stock_reservations'),3);
 await db.exec('alter table public.live_streams drop constraint fixture_keeps_pin');
 assert.deepEqual((await Promise.all([requeue(id(12),id(2)),requeue(id(12),id(2))])).sort(),['duplicate','requeued']);
 assert.equal(await ready(id(12),id(2)),false);
 assert.equal(await count('soldkicks_auction_direct.winner_stock_reservations'),2);
 assert.equal(await count('public.orders'),1);
 assert.equal(await count('soldkicks_auction_direct.due_rounds'),3);
 assert.deepEqual((await db.query("select status,pinned_listing_id from public.live_streams where id=$1",[id(12)])).rows,
   [{status:'live',pinned_listing_id:null}]);
 assert.deepEqual((await db.query("select status,stream_id,ends_at from public.sneaker_listings where id=$1",[id(22)])).rows,
   [{status:'queued',stream_id:null,ends_at:null}]);
 assert.deepEqual((await db.query('select state from soldkicks_auction_direct.due_rounds order by round_id')).rows,
   [{state:'paid_terminal'},{state:'zero_capture_terminal'},{state:'claimed'}]);
});
