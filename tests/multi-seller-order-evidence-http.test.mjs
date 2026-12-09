import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getMultiSellerOrderEvidence,readMultiSellerOrderEvidenceKey} from '../src/lib/soldkicks-multi-seller-order-evidence-http.mjs';

const id='00000000-0000-4000-8000-000000000002',actor='00000000-0000-4000-8000-000000000001';
const origin='https://soldkicks.com',path='/api/orders/'+id+'/auction-evidence';
const key=('rk_live_'+'Y'.repeat(24));
const env={VERCEL_ENV:'production',NEXT_PUBLIC_APP_URL:origin,NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
 SOLDKICKS_MULTI_SELLER_ORDER_EVIDENCE_MODE:'read-only',SOLDKICKS_MULTI_SELLER_ORDER_EVIDENCE_READ_KEY:key};
const request=(options={},url=origin+path)=>new Request(url,options);
const actorOk={id:actor,emailVerified:true,isAnonymous:false};
const trustedResult={state:'refunded',orderId:id,role:'seller',amountCents:1300,currency:'usd'};
function harness(overrides={}){
 const calls=[];
 const run=(request,reqId=id)=>getMultiSellerOrderEvidence(request,reqId,{
  env,viewer:async()=>{calls.push('viewer');return actorOk;},
  observe:async args=>{calls.push(args);return trustedResult;},...overrides,
 });
 return {run,calls};
}

test('scope admits a separately provisioned restricted read key on the exact website and audited database only',()=>{
 assert.equal(readMultiSellerOrderEvidenceKey(env),key);
 for(const variant of [{SOLDKICKS_MULTI_SELLER_ORDER_EVIDENCE_MODE:undefined},{VERCEL_ENV:'preview'},
  {NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'},{NEXT_PUBLIC_APP_URL:'https://www.soldkicks.com'},
  {SOLDKICKS_MULTI_SELLER_ORDER_EVIDENCE_READ_KEY:('sk_live_'+'Z'.repeat(24))},
  {SOLDKICKS_MULTI_SELLER_ORDER_EVIDENCE_READ_KEY:('rk_test_'+randomBytes(24).toString('hex'))},
  {SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY:key},{SOLDKICKS_DIRECT_AUCTION_OPERATOR_STRIPE_READ_KEY:key},
  {SOLDKICKS_MULTI_SELLER_AUCTION_WORKER_KEY:key},{SOLDKICKS_MULTI_SELLER_AUCTION_RECONCILE_KEY:key}])
  assert.equal(readMultiSellerOrderEvidenceKey({...env,...variant}),null);
});

test('disabled, wrong-origin, non-GET, or extra parameters receive indistinguishable private 404 before auth/provider',async()=>{
 const f=harness();
 for(const req of [request({method:'POST'}),request({headers:{'sec-fetch-site':'cross-site'}}),
  request({headers:{origin:'https://external.example'}}),request({},origin+path+'?sellerAccount=acct_Injection'),
  request({},'https://external.example'+path),request({},origin+path+'/other')]){
  const reply=await f.run(req);
  assert.equal(reply.status,404);assert.match(reply.headers.get('cache-control'),/private, no-store/);
  assert.deepEqual(await reply.json(),{state:'unavailable'});
 }
 assert.deepEqual(f.calls,[]);
 const x=harness({env:{}});assert.equal((await x.run(request())).status,404);assert.deepEqual(x.calls,[]);
});

test('confirmed session actor is forwarded once, response forbids provider identifiers and private information',async()=>{
 const f=harness({observe:async args=>{
   assert.deepEqual(args,{key,orderId:id,viewer:actorOk});
   return {...trustedResult,stripeAccount:'acct_NeverExpose',shipping:{name:'Private'},intentId:'pi_NeverExpose'};
 }});
 const reply=await f.run(request());
 assert.equal(reply.status,200);assert.deepEqual(await reply.json(),trustedResult);
 for(const viewer of [null,{...actorOk,emailVerified:false},{...actorOk,isAnonymous:true}]){
  const x=harness({viewer:async()=>viewer});
  assert.equal((await x.run(request())).status,404);assert.deepEqual(x.calls,[]);
 }
 const x=harness({observe:async()=>({state:'manual_review',intentId:'private'})});
 const review=await x.run(request());
 assert.equal(review.status,409);assert.deepEqual(await review.json(),{state:'manual_review'});
});

test('actual Next composition exports GET only and supplies only read-scoped provider calls',()=>{
 const route=readFileSync(new URL('../src/app/api/orders/[id]/auction-evidence/route.ts',import.meta.url),'utf8');
 const runtime=readFileSync(new URL('../src/lib/soldkicks-multi-seller-order-evidence-runtime.ts',import.meta.url),'utf8');
 assert.match(route,/export async function GET/);
 assert.doesNotMatch(route,/export (?:async )?function (?:POST|PATCH|PUT|DELETE)/);
 assert.match(runtime,/^import 'server-only'/);
 assert.match(runtime,/args.p_actor!==actor.id\|\|args.p_order!==orderId/);
 assert.doesNotMatch(runtime,/\b(?:create|update|insert|capture|cancel|confirm)\(/);
});
