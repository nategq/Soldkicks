import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {buildOpenAuctionObservation,parseOpenAuctionObservationLocator,readOpenAuctionObservationScope}
  from '../src/lib/soldkicks-open-auction-observation.mjs';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const room=uid(1),round=uid(2),seller=uid(3),other=uid(4);
const env={VERCEL_ENV:'production',NEXT_PUBLIC_APP_URL:'https://soldkicks.com',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',SOLDKICKS_OPEN_AUCTION_OBSERVATION_MODE:'read-only'};
const base=env.NEXT_PUBLIC_APP_URL+'/api/live/open-seller-auction/observe';
const exact=base+'?roomId='+room+'&roundId='+round;
const row={roomId:room,roundId:round,state:'preparing',serverNow:'2026-12-09T12:00:00Z',
  openingCents:1750,startsAt:null,endsAt:null,canBid:false,readyToBid:false,
  sellerAccount:'acct_SensitiveSeller',buyerId:other,consentId:uid(9)};
const session=id=>({id,emailVerified:true,isAnonymous:false});
const read=(fn,id=seller,scope=readOpenAuctionObservationScope(env))=>buildOpenAuctionObservation({scope,viewer:async()=>session(id),readActor:fn});

test('read-only observation is default-off and limited to the exact SoldKicks lane',async()=>{
 let reached=0;
 const unsafe=()=>{reached++;return row;};
 for(const e of [{...env,SOLDKICKS_OPEN_AUCTION_OBSERVATION_MODE:undefined},
  {...env,SOLDKICKS_OPEN_AUCTION_PAID_MODE:'enabled'},{...env,NEXT_PUBLIC_APP_URL:'https://somewhere.invalid'},
  {...env,NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'},{...env,VERCEL_ENV:'development'}]){
   assert.equal(readOpenAuctionObservationScope(e),null);
   assert.equal((await read(unsafe,seller,readOpenAuctionObservationScope(e)).get(new Request(exact))).status,404);
 }
 assert.equal((await read(unsafe,seller,{origin:env.NEXT_PUBLIC_APP_URL}).get(new Request(exact))).status,404);
 assert.equal(reached,0);
});
test('both exact and latest own room are tied to verified actor; output omits identities and checkout data',async()=>{
 const reads=[];
 const r=read(async x=>{reads.push(x);return x.actorId===seller?row:null;});
 const exactRes=await r.get(new Request(exact,{headers:{'Sec-Fetch-Site':'same-origin'}}));
 assert.equal(exactRes.status,200);
 assert.equal(exactRes.headers.get('cache-control'),'private, no-store');
 const x=await exactRes.json();
 assert.deepEqual(x,{roomId:room,roundId:round,state:'preparing',serverNow:'2026-12-09T12:00:00.000Z',
  openingCents:1750,startsAt:null,endsAt:null,canBid:false,readyToBid:false,paymentsEnabled:false});
 assert.equal((await r.get(new Request(base+'?roomId='+room))).status,200);
 assert.deepEqual(reads,[{roomId:room,roundId:round,actorId:seller},{roomId:room,roundId:null,actorId:seller}]);
 assert.equal((await read(async x=>x.actorId===seller?row:null,other).get(new Request(exact))).status,404);
 assert.equal(await r.observe({roomId:room,roundId:uid(8)}),null);
});
test('active payload, other room and malformed HTTP cannot expose or mutate the draft',async()=>{
 for(const x of [{...row,state:'open'},{...row,startsAt:'2026-12-09'},{...row,canBid:true},
  {...row,roomId:other},{...row,readyToBid:true},{...row,openingCents:499}]){
   assert.equal((await read(async()=>x).get(new Request(exact))).status,404);
 }
 let touched=0;
 const r=read(async()=>{touched++;return row;});
 for(const req of [new Request(exact,{method:'POST'}),new Request(exact,{headers:{origin:'https://somewhere.invalid'}}),
  new Request(exact,{headers:{'sec-fetch-site':'same-site'}}),new Request(exact+'&roomId='+room),
  new Request(exact+'&sellerAccount=acct_bogus'),new Request(exact.replace('/observe','/other'))])
  assert.equal((await r.get(req)).status,404);
 assert.equal(touched,0);
 assert.equal(parseOpenAuctionObservationLocator(new URLSearchParams({roomId:room,roundId:'null'})),null);
});
test('Next endpoint exposes GET only and the private page uses the same verified RPC reader',()=>{
 const route=readFileSync(new URL('../src/app/api/live/open-seller-auction/observe/route.ts',import.meta.url),'utf8');
 const runtime=readFileSync(new URL('../src/lib/soldkicks-open-auction-observation-runtime.ts',import.meta.url),'utf8');
 const page=readFileSync(new URL('../src/app/sell/studio/open-auction/page.tsx',import.meta.url),'utf8');
 assert.match(route,/export function GET/);assert.doesNotMatch(route,/export (?:async )?function POST/);
 assert.match(runtime,/\.rpc\('soldkicks_auction_read_multi_seller_admission_v1'/);
 assert.equal((runtime.match(/\.rpc\(/g)??[]).length,1);
 assert.match(page,/openAuctionObservationRuntime\(\)\.observe\(locator\)/);
});
