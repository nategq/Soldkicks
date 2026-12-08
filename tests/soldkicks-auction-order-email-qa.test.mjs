import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {handleSandboxOrderNotice} from '../src/lib/soldkicks-auction-order-email-qa.mjs';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const orderId=uid(1),buyerId=uid(2),sellerId=uid(3),round=uid(4),bid=uid(5),listing=uid(6);
const buyerTo='owner+soldkicksqabuyer@gmail.com',sellerTo='owner+soldkicksqaseller@gmail.com',token='a'.repeat(64);
const origin='https://soldkicks-test-extra-a4a9.vercel.app';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-auction-winner-charge',VERCEL_URL:new URL(origin).hostname,
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',STRIPE_MODE:'test',
 RESEND_API_KEY:'disabled-soldkicks-direct-qa-no-mail',SOLDKICKS_QA_ORDER_EMAIL_ENABLED:'true',
 SOLDKICKS_QA_ORDER_EMAIL_TOKEN:token,SOLDKICKS_QA_ORDER_EMAIL_RESEND_KEY:'re_qaSyntheticKey99',
 SOLDKICKS_QA_ORDER_EMAIL_ORDER_ID:orderId,SOLDKICKS_QA_ORDER_EMAIL_BUYER_ID:buyerId,SOLDKICKS_QA_ORDER_EMAIL_SELLER_ID:sellerId,
 SOLDKICKS_QA_ORDER_EMAIL_INBOX_SHA256:createHash('sha256').update('owner@gmail.com').digest('hex'),
 SOLDKICKS_QA_ORDER_EMAIL_BUYER_TO:buyerTo,SOLDKICKS_QA_ORDER_EMAIL_SELLER_TO:sellerTo};
const order={id:orderId,buyer_id:buyerId,seller_id:sellerId,amount_cents:1300};
function request(auth=token,body,url=origin){return new Request(url+'/api/sandbox/auction-winner-charge/order-email-qa',{
  method:'POST',headers:{authorization:'Bearer '+auth},...(body?{body}:{})});
}
function fixture(options={}){
  const sent=[],marked=new Set(),leases=new Set();
  return {sent,api:{env,lookup:async()=>order,
    reserve:async (_order,_buyer,_seller,kind)=>marked.has(kind)?{state:'already_accepted'}:leases.has(kind)?{state:'in_progress'}:
      (leases.add(kind),{state:'claimed',lease:uid(11)}),
    mark:async (_order,_buyer,_seller,kind)=>{marked.add(kind);return true;},
    render:({href,subject,message,cta})=>{const link='https://soldkicks.com'+href;
      return {subject,text:message+' '+cta+' '+link,html:'<p>'+message+'</p><a href="'+link+'">'+cta+'</a>'};},
    fetcher:async (url,o)=>{sent.push({url,header:o.headers['Idempotency-Key'],payload:JSON.parse(o.body)});
      return Response.json({id:uid(55)});},...options}};
}
test('accepted sends use exact owner QA aliases and live app notice copy without sending a real charge or Preview bypass',async()=>{
 const {api,sent}=fixture();const r=await handleSandboxOrderNotice(request(),api);
 assert.deepEqual((await r.json()).results,[{kind:'buyer-order-paid',state:'accepted'},{kind:'seller-new-sale',state:'accepted'}]);
 assert.deepEqual(sent.map(s=>s.payload.to),[[buyerTo],[sellerTo]]);
 for(const x of sent){
  assert.equal(x.url,'https://api.resend.com/emails');
  assert.equal(x.payload.from,'SoldKicks <support@soldkicks.com>');
  assert.match(x.payload.subject,/SANDBOX QA — NO REAL CHARGE/);
  assert.doesNotMatch(x.payload.text,/Bearer|x-vercel-protection-bypass|qaSyntheticKey/);
 }
 assert.ok(sent[0].payload.text.includes('$13.00'));
 assert.ok(sent[0].payload.html.includes(origin+'/profile?view=purchases#purchases'));
 assert.ok(sent[1].payload.html.includes(origin+'/orders/'+orderId));
 const duplicate=await handleSandboxOrderNotice(request(),api);
 assert.deepEqual((await duplicate.json()).results.map(x=>x.state),['already_accepted','already_accepted']);
 assert.equal(sent.length,2);
});
test('cannot send to new recipients, turn on general mail, choose another fixture, use production, or omit authorization',async()=>{
 const fail=()=>assert.fail('must not use transport or read database');
 for(const userEnv of [
   {...env,VERCEL_ENV:'production'},{...env,NEXT_PUBLIC_SUPABASE_URL:'https://live.supabase.co'},
   {...env,SOLDKICKS_QA_ORDER_EMAIL_BUYER_TO:'other+soldkicksqabuyer@gmail.com'},
   {...env,RESEND_API_KEY:'re_anotherKey'},{...env,SOLDKICKS_QA_ORDER_EMAIL_ENABLED:'false'},
 ]){
   const {api}=fixture({env:userEnv,lookup:fail,fetcher:fail});
   assert.equal((await handleSandboxOrderNotice(request(),api)).status,404);
 }
 const {api}=fixture({lookup:fail,fetcher:fail});
 assert.equal((await handleSandboxOrderNotice(request('wrongToken'),api)).status,404);
 assert.equal((await handleSandboxOrderNotice(request(token,'{"recipient":"other@example.invalid"}'),api)).status,400);
 assert.equal((await handleSandboxOrderNotice(request(token,undefined,'https://soldkicks.com'),api)).status,404);
 const bad=fixture({lookup:async()=>({...order,id:uid(99)}),fetcher:fail});
 assert.equal((await handleSandboxOrderNotice(request(),bad.api)).status,404);
});
test('hosted POST empty streams are allowed but request payloads are not routed',async()=>{
 const url=origin+'/api/sandbox/auction-winner-charge/order-email-qa';
 const signed={authorization:'Bearer '+token};
 const closed=new ReadableStream({start(c){c.close();}});
 const x=fixture();
 const received=await handleSandboxOrderNotice(new Request(url,{method:'POST',
   body:closed,duplex:'half',headers:{...signed,'content-length':'0'}}),x.api);
 assert.equal(received.status,200);assert.equal(x.sent.length,2);
 const never=()=>assert.fail('Unexpected ledger or mail access');
 const fail=fixture({lookup:never,fetcher:never});
 const bytes=new ReadableStream({start(c){c.enqueue(new Uint8Array([1]));c.close();}});
 const invalid=await handleSandboxOrderNotice(new Request(url,{method:'POST',
   body:bytes,duplex:'half',headers:signed}),fail.api);
 assert.equal(invalid.status,400);
 assert.equal((await handleSandboxOrderNotice(new Request(url,{method:'POST',
   headers:{...signed,'content-length':'1'}}),fail.api)).status,400);
});
test('network ambiguity never marks as accepted and concurrent or repeated invocations do not send again',async()=>{
 let calls=0;
 const {api}=fixture({fetcher:async()=>{calls++;throw Error('timeout');}});
 const first=await handleSandboxOrderNotice(request(),api);
 assert.deepEqual((await first.json()).results.map(x=>x.state),['reconcile','reconcile']);
 const second=await handleSandboxOrderNotice(request(),api);
 assert.deepEqual((await second.json()).results.map(x=>x.state),['in_progress','in_progress']);
 assert.equal(calls,2);
});
test('service-only ledger ties both parties to the signed paid order and fences lease/fingerprint/replay',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema soldkicks_direct_qa;create table soldkicks_direct_qa.fixtures(noop int);
 create schema soldkicks_winner_qa;
 create table public.orders(id uuid,listing_id uuid,buyer_id uuid,seller_id uuid,status text,payment_livemode bool,is_official bool,
  is_dropship bool,stripe_session_id text,stripe_payment_intent_id text,stripe_account_id text,amount_cents int,fee_cents int);
 create table soldkicks_winner_qa.paid_orders(order_id uuid,round_id uuid,intent_id text);
 create table soldkicks_winner_qa.order_snapshots(round_id uuid,bid_id uuid,buyer_id uuid);
 create table soldkicks_winner_qa.order_fixtures(round_id uuid,listing_id uuid);
 create table soldkicks_winner_qa.rounds(id uuid,seller_id uuid,seller_account text,state text,top_bid uuid,intent_id text);
 create table soldkicks_winner_qa.bids(id uuid,round_id uuid,buyer_id uuid,amount_cents int);
 create table soldkicks_winner_qa.notice_outbox(order_id uuid,kind text,recipient_id uuid,primary key(order_id,kind));
 `);
 await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-auction-winner-order-email-sandbox.sql',import.meta.url),'utf8'));
 await db.query("insert into public.orders values($1,$2,$3,$4,'awaiting_shipment',false,false,false,null,'pi_synth','acct_synth',1300,91)",
   [orderId,listing,buyerId,sellerId]);
 await db.query("insert into soldkicks_winner_qa.paid_orders values($1,$2,'pi_synth')",[orderId,round]);
 await db.query("insert into soldkicks_winner_qa.order_snapshots values($1,$2,$3)",[round,bid,buyerId]);
 await db.query("insert into soldkicks_winner_qa.order_fixtures values($1,$2)",[round,listing]);
 await db.query("insert into soldkicks_winner_qa.rounds values($1,$2,'acct_synth','paid',$3,'pi_synth')",[round,sellerId,bid]);
 await db.query("insert into soldkicks_winner_qa.bids values($1,$2,$3,1300)",[bid,round,buyerId]);
 await db.query("insert into soldkicks_winner_qa.notice_outbox values($1,'buyer-order-paid',$2),($1,'seller-new-sale',$3)",
   [orderId,buyerId,sellerId]);
 const op=async (name,x={})=>(await db.query("select public.soldkicks_winner_order_email_qa($1,$2::jsonb) as data",
  [name,JSON.stringify({orderId,buyerId,sellerId,...x})])).rows[0].data;
 await db.exec('set role authenticated;');await assert.rejects(op('lookup'),/permission denied/);
 await db.exec('set role anon;');await assert.rejects(op('lookup'),/permission denied/);
 await db.exec('set role service_role;');
 assert.equal(await op('lookup',{sellerId:uid(15)}),null);
 assert.deepEqual(await op('lookup'),order);
 const kind='buyer-order-paid',fingerprint='1'.repeat(64),providerId=uid(99);
 const c=await op('reserve',{kind,fingerprint});assert.equal(c.state,'claimed');
 assert.equal((await op('reserve',{kind,fingerprint})).state,'in_progress');
 assert.equal((await op('reserve',{kind,fingerprint:'2'.repeat(64)})).state,'payload_conflict');
 assert.equal(await op('mark',{kind,lease:uid(20),providerId}),false);
 assert.equal(await op('mark',{kind,lease:c.lease,providerId}),true);
 assert.equal((await op('reserve',{kind,fingerprint})).state,'already_accepted');
 await db.exec("reset role; update public.orders set payment_livemode=true; set role service_role;");
 assert.equal(await op('lookup'),null);
});
