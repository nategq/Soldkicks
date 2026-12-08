import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [seller,other,room,listing]=[1,2,3,4].map(uid), acct='acct_sandboxExample';
const file=path=>readFile(new URL('../'+path,import.meta.url),'utf8');

async function fixture(t){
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
  insert into public.marketplace_profiles values ('${seller}',true,'${acct}','US'),('${other}',true,'acct_foreign','US');`);
 const prefix='supabase/release-candidates/soldkicks-auction-';
 for(const name of ['winner-charge','winner-room'])await db.exec(await file(prefix+name+'.sql'));
 await db.exec(`create table soldkicks_winner_qa.order_fixtures(round_id uuid primary key references soldkicks_winner_qa.rounds(id),listing_id uuid not null,active boolean not null default true);
  create table soldkicks_winner_qa.shipping_consents(seller_account text,buyer_id uuid,consent_id uuid,shipping jsonb);`);
 for(const name of ['rehearsal-entry','ready-before-clock','ended-room-cleanup'])
   await db.exec(await file(prefix+name+'.sql'));
 const add=async(r,id,who=seller,account=acct)=>{
   await db.query("insert into public.live_streams values ($1,$2,'live',null)",[r,who]);
   await db.query(`insert into public.sneaker_listings values($1,$2,'Test sneaker','Test','live_auction',
    'queued',false,false,9,'US',array['shoe.webp'],null,1500,null,false)`,[id,who]);
   return (await db.query("select public.soldkicks_rehearsal_entry_qa('prepare',$1) as result",[
    {actorId:who,roomId:r,sellerAccountId:account,listingId:id,openingBidCents:1500}
   ])).rows[0].result.roundId;
 };
 const finish=async(r=room,who=seller,account=acct)=>(await db.query('select public.soldkicks_finish_rehearsal_room_qa($1,$2,$3) as result',[r,who,account])).rows[0].result;
 return {db,add,finish};
}

test('owned prepared round can End Stream and return sneaker once without a legacy order',async t=>{
 const {db,add,finish}=await fixture(t);
 const round=await add(room,listing);
 for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);await assert.rejects(()=>finish(),/permission denied/);await db.exec('reset role');
 }
 await db.exec('set role service_role');
 assert.equal(await finish(room,other),null);assert.equal(await finish(room,seller,'acct_foreign'),null);
 assert.deepEqual(await finish(),{listingRequeued:true});
 assert.deepEqual(await finish(),{listingRequeued:true});
 assert.equal(await finish(room,seller,'acct_foreign'),null);
 await db.exec('reset role');
 assert.deepEqual((await db.query('select status,stream_id from public.sneaker_listings where id=$1',[listing])).rows,
   [{status:'queued',stream_id:null}]);
 assert.deepEqual((await db.query('select status,pinned_listing_id from public.live_streams where id=$1',[room])).rows,
   [{status:'ended',pinned_listing_id:null}]);
 assert.deepEqual((await db.query('select state,intent_id from soldkicks_winner_qa.rounds where id=$1',[round])).rows,
   [{state:'canceled',intent_id:null}]);
 assert.equal((await db.query('select count(*)::int n from soldkicks_winner_qa.ended_preparations')).rows[0].n,1);
 assert.equal((await db.query('select count(*)::int n from public.orders')).rows[0].n,0);
 assert.equal((await db.query('select active from soldkicks_winner_qa.order_fixtures where round_id=$1',[round])).rows[0].active,false);
});
test('prepare sweep repairs already ended rooms for exact seller only; refuses any active or financial work',async t=>{
 const {db,add,finish}=await fixture(t);
 const round=await add(room,listing);
 const r2=uid(12), l2=uid(13), r3=uid(14), l3=uid(15), r4=uid(17), l4=uid(18);
 const [second,third,fourth]=[await add(r2,l2,other,'acct_foreign'),await add(r3,l3),await add(r4,l4)];
 await db.query("update public.live_streams set status='ended' where id=any($1)",[[room,r2]]);
 await db.query("update soldkicks_winner_qa.rounds set state='closed' where id=$1",[third]);
 await db.query("insert into public.orders values($1,$2,'pending')",[uid(21),l4]);
 assert.deepEqual(await finish(r3),{listingRequeued:false});assert.equal(await finish(r4),null);
 await db.exec('set role service_role');
 for(let i=0;i<2;i++)await db.query('select public.soldkicks_requeue_ended_preparations_qa($1,$2)',[seller,acct]);
 await db.exec('reset role');
 const states=await db.query('select id,state from soldkicks_winner_qa.rounds');
 assert.deepEqual(Object.fromEntries(states.rows.map(row=>[row.id,row.state])),{
  [round]:'canceled',[second]:'preparing',[third]:'closed',[fourth]:'preparing'});
 assert.equal((await db.query('select count(*)::int n from public.orders')).rows[0].n,1);
});
test('room endpoint uses cleanup before legacy end handlers only under the existing exact Preview gate',async()=>{
 const route=await file('src/app/api/rooms/route.ts');
 assert.match(route,/if \(payload.action==='prepare'\) \{\s*if\(winnerRehearsalEntry\(process.env\)\)\{\s*const stale=await client.rpc\('soldkicks_requeue_ended_preparations_qa'/);
 const before=route.indexOf("if(room&&payload.action==='end'&&winnerRehearsalEntry(process.env))");
 const after=route.indexOf("if(room?.status==='ended'");
 assert.ok(before>=0&&after>before);
 assert.doesNotMatch(route.slice(before,after),/releaseNow|processLiveWinner|finish_live_room|stripe\./i);
});
