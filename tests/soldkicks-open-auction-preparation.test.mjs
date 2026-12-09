import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {buildOpenAuctionPreparation,readOpenAuctionPreparationScope} from '../src/lib/soldkicks-open-auction-preparation.mjs';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const room=uid(1),round=uid(2),listing=uid(3),owner=uid(4),stranger=uid(5);
const origin='https://soldkicks.com';
const url=origin+'/api/live/open-seller-auction/prepare';
const env={VERCEL_ENV:'production',NEXT_PUBLIC_APP_URL:origin,
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',SOLDKICKS_OPEN_AUCTION_OBSERVATION_MODE:'read-only',
  SOLDKICKS_OPEN_AUCTION_PREPARATION_MODE:'staged-only'};
const stage={action:'stage',roomId:room,roundId:round,listingId:listing,openingCents:1750};
const retire={action:'retire',roomId:room,roundId:round};
const result={state:'preparing',roomId:room,roundId:round,openingCents:1750,serverNow:'2026-12-09T12:00:00Z',
  startsAt:null,endsAt:null,canBid:false,readyToBid:false,sellerAccount:'acct_OpaqueSeller',buyerId:uid(9)};
const post=(body,opts={})=>new Request(opts.url??url,{method:'POST',headers:{'Content-Type':'application/json',
  Origin:opts.origin??origin,'Sec-Fetch-Site':opts.site??'same-origin'},body:JSON.stringify(body)});
function fixture(over={}){
 const calls=[];
 const handle=buildOpenAuctionPreparation({scope:readOpenAuctionPreparationScope(env),
   viewer:async()=>({id:owner,emailVerified:true,isAnonymous:false}),stage:async args=>{calls.push(['stage',args]);return args.actorId===owner?result:null;},
   retire:async args=>{calls.push(['retire',args]);return args.actorId===owner&&args.roomId===room&&args.roundId===round;},...over});
 return {calls,handle};
}

test('unforgeable closed gate, exact origin and valid auth precede any database write',async()=>{
 for(const scope of [null,{origin,canStage:true},readOpenAuctionPreparationScope({...env,SOLDKICKS_OPEN_AUCTION_PAID_MODE:'enabled'}),
   readOpenAuctionPreparationScope({...env,SOLDKICKS_OPEN_AUCTION_PREPARATION_MODE:undefined})]){
  const x=fixture({scope});assert.equal((await x.handle(post(stage))).status,404);assert.deepEqual(x.calls,[]);
 }
 const x=fixture();
 for(const req of [post(stage,{origin:'https://elsewhere.invalid'}),post(stage,{site:'same-site'}),
   post(stage,{url:url+'?x=1'}),post({...stage,sellerId:owner}),post({...stage,openingCents:1750.5}),
   post({...retire,authorization:'irrelevant'}),post({...stage,action:'start'}),
   post({...stage,listingId:'x'.repeat(1100)}),new Request(url)]){
   assert.equal((await x.handle(req)).status,404);
 }
 assert.deepEqual(x.calls,[]);
 const y=fixture({viewer:async()=>({id:owner,emailVerified:false,isAnonymous:false})});
 assert.equal((await y.handle(post(stage))).status,404);assert.deepEqual(y.calls,[]);
});
test('stage calls only exact frozen mapping RPC coordinates; response fails closed and redacts private routing',async()=>{
 const x=fixture();
 const reply=await x.handle(post(stage));
 assert.equal(reply.status,200);assert.equal(reply.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(x.calls,[['stage',{actorId:owner,roomId:room,roundId:round,listingId:listing,openingCents:1750}]]);
 const {sellerAccount,buyerId,...discard}=result;void sellerAccount;void buyerId;
 assert.deepEqual(await reply.json(),{...discard,serverNow:'2026-12-09T12:00:00.000Z',paymentsEnabled:false});
 for(const bad of [{roundId:uid(6)},{openingCents:1000},{state:'open'},{canBid:true}]){
  assert.equal((await fixture({stage:async()=>({...result,...bad})}).handle(post(stage))).status,404);
 }
 const strangerReq=fixture({viewer:async()=>({id:stranger,emailVerified:true,isAnonymous:false})});
 assert.equal((await strangerReq.handle(post(stage))).status,404);
});
test('retire-only drains drafts without opening stage or accepting another owner or locator',async()=>{
 const x=fixture({scope:readOpenAuctionPreparationScope({...env,SOLDKICKS_OPEN_AUCTION_PREPARATION_MODE:'retire-only'})});
 assert.equal((await x.handle(post(stage))).status,404);assert.deepEqual(x.calls,[]);
 assert.equal((await x.handle(post({...retire,roundId:uid(7)}))).status,404);
 assert.deepEqual(await (await x.handle(post(retire))).json(),{state:'retired',roomId:room,roundId:round,paymentsEnabled:false});
 assert.equal((await fixture({viewer:async()=>({id:stranger,emailVerified:true,isAnonymous:false})}).handle(post(retire))).status,404);
});
test('Next transport owns only the two approved nonpayment RPCs',()=>{
 const route=readFileSync(new URL('../src/app/api/live/open-seller-auction/prepare/route.ts',import.meta.url),'utf8');
 const runtime=readFileSync(new URL('../src/lib/soldkicks-open-auction-preparation-runtime.ts',import.meta.url),'utf8');
 assert.match(route,/export function POST/);assert.doesNotMatch(route,/export (?:async )?function GET/);
 assert.deepEqual([...runtime.matchAll(/\.rpc\('([^']+)'/g)].map(x=>x[1]),
  ['soldkicks_auction_stage_multi_seller_admission_v1','soldkicks_auction_retire_multi_seller_admission_v1']);
});
