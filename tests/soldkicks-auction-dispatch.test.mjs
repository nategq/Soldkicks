import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {activePilot,schedulerHeaders} from './soldkicks-auction-production-config.fixture.mjs';
import {handleAuctionDispatch} from '../src/lib/soldkicks-auction-worker-http.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const round={roomId:id(1),roundId:id(2)};
const env={VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:'verify',SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET:'fixture-only-'.repeat(4)};
const req=(suffix='',token=env.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET,timestamp)=>new Request('https://soldkicks.com/api/internal/auction-worker'+suffix,
  {method:'HEAD',headers:schedulerHeaders(token,timestamp)});
test('scheduler is unavailable by default and never runs a payment in verify or Preview',async()=>{
  let calls=0;
  const ports={discoverDue:async limit=>{assert.equal(limit,3);return [round];},
    runExactRound:async()=>{calls++;},cleanupEntryHolds:async()=>{calls++;}};
  const now=Math.floor(Date.now()/1000);
  for(const [mode,extra,r,code] of [
    ['off',{},req(),404],['live',{},req(),404],['verify',{VERCEL_ENV:'preview'},req(),404],
    ['verify',{},req('?roomId='+id(9)),404],['verify',{},req('','wrong-token'),404],
    ['verify',{},req('',undefined,String(now-31)),404],['verify',{},req('',undefined,String(now+60)),404],
    ['verify',{},new Request('https://soldkicks.com/api/internal/auction-worker',
      {method:'HEAD',headers:{authorization:'Bearer '+env.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET}}),404],
    ['verify',{},req(),200]
  ]){
    const out=await handleAuctionDispatch(r,{...ports,env:{...env,SOLDKICKS_DIRECT_AUCTION_WORKER_MODE:mode,...extra}});
    assert.equal(out.status,code);
    if(code===200){assert.equal(out.headers.get('x-soldkicks-auction-state'),'verified_read_only');assert.equal(await out.text(),'');}
  }
  assert.equal(calls,0);
});
test('explicitly activated worker sees only bounded exact pairs returned by trusted discovery',async()=>{
  const live={...activePilot,SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET:env.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET};
  const calls=[];
  const runExactRound=async x=>{calls.push(x);return {state:'await_signed_terminal'};};
  const pending=[];let reviews=0;
  const defer=work=>{pending.push(work);};
  const reportReview=()=>{reviews++;};
  for(const rows of [[round,round],[{roomId:id(1),roundId:'unknown'}],Array.from({length:4},(_,i)=>({roomId:id(i),roundId:id(i+10)}))]){
    const out=await handleAuctionDispatch(req(),{env:live,discoverDue:async()=>rows,runExactRound,defer,reportReview});
    assert.equal(out.status,202);assert.equal(out.headers.get('x-soldkicks-auction-state'),'accepted');
    await pending.shift()();
  }
  assert.deepEqual(calls,[]);
  assert.equal(reviews,3);
  assert.equal((await handleAuctionDispatch(req(),{env:live,discoverDue:async()=>[round],runExactRound})).status,503);
  assert.equal((await handleAuctionDispatch(req(),{env:live,discoverDue:async()=>[round],runExactRound,defer,reportReview})).status,202);
  assert.deepEqual(calls,[]);
  await pending.shift()();
  assert.deepEqual(calls,[round]);
});
test('candidate discovery selects only due live mapped pilot rounds, including unfinished claims',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  const load=p=>readFile(new URL(p,import.meta.url),'utf8');
  await db.exec(await load('./due-round-739ccdf-schema-fixture.sql'));
  await db.exec(`
    create table public.live_streams(id uuid primary key,seller_id uuid,status text,pinned_listing_id uuid);
    create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text,status text,is_official boolean,is_dropship boolean);
    create table public.soldkicks_live_direct_seller_pilot(profile_id uuid primary key, stripe_account_id text,consent_at timestamptz);
  `);
  for(const n of ['due-round','durable-settlement','scheduler'])await db.exec(await load('../supabase/release-candidates/soldkicks-live-direct-auction-'+n+'.sql'));
  await db.query("insert into public.soldkicks_live_direct_seller_pilot values ($1,'acct_Approved',now())",[id(90)]);
  for(const [n,state,delay,account,roomLive,isOfficial] of [
    [1,'open',-60,'acct_Approved',true,false],[2,'claimed',-30,'acct_Approved',true,false],
    [3,'open',300,'acct_Approved',true,false],[4,'open',-90,'acct_Other',true,false],
    [5,'open',-90,'acct_Approved',false,false],[6,'open',-90,'acct_Approved',true,true],
  ]){
    await db.query("insert into public.live_streams values ($1,$2,$3,$4)",[id(n),id(90),roomLive?'live':'ended',id(n+10)]);
    await db.query("insert into public.sneaker_listings values ($1,$2,'live_auction','active',$3,false)",[id(n+10),id(90),isOfficial]);
    await db.query(`insert into soldkicks_auction_direct.due_rounds
      (round_id,room_id,listing_id,seller_id,seller_account,opened_at,closes_at,state)
      values ($1,$2,$3,$4,$5,clock_timestamp()-interval '2 min',clock_timestamp()+make_interval(secs=>$6),$7)`,
      [id(n+30),id(n),id(n+10),id(90),account,delay,state]);
  }
  await db.exec('set role service_role');
  const r=await db.query("select * from public.soldkicks_auction_list_due_mapped_pilot_rounds($1,'acct_Approved',3)",[id(90)]);
  assert.deepEqual(r.rows,[{roomId:id(1),roundId:id(31)},{roomId:id(2),roundId:id(32)}]);
  assert.deepEqual((await db.query("select * from public.soldkicks_auction_list_due_mapped_pilot_rounds($1,'acct_Approved',99)",[id(90)])).rows,[]);
  await db.exec('reset role; set role authenticated');
  await assert.rejects(db.query("select * from public.soldkicks_auction_list_due_mapped_pilot_rounds($1,'acct_Approved',3)",[id(90)]),/permission denied/);
});
test('entry hold recovery finishes even when winner discovery fails, without invoking winner work',async()=>{
  const live={...activePilot,SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET:env.SOLDKICKS_DIRECT_AUCTION_SCHEDULER_SECRET};
  let cleanup=0,review=0,callback;
  const result=await handleAuctionDispatch(req(),{env:live,
    discoverDue:async()=>{throw Error('winner lookup interrupted');},
    runExactRound:async()=>assert.fail('winner path must not run without a due round'),
    defer:work=>{callback=work;},reportReview:()=>{review++;},
    async cleanupEntryHolds(){
      await new Promise(resolve=>setTimeout(resolve,10));cleanup++;return {state:'complete'};
    },
  });
  assert.equal(result.status,202);assert.equal(cleanup,0);
  await callback();assert.equal(cleanup,1);assert.equal(review,1);
});
