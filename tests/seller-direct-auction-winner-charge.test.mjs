import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {handleWinnerAuction,handleWinnerAuctionWebhook} from '../src/lib/seller-direct-auction-winner-charge.mjs';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const buyer=uid(1), seller=uid(2), roundId=uid(3), consentId=uid(4), checkId=uid(5), claimKey=uid(6);
const acct='acct_testSeller', customer='cus_testBuyer', pm='pm_testBuyer', sid='cs_test_savedBuyer';
const secret='whsec_winnerSyntheticKey';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-auction-winner-charge',
  VERCEL_URL:'soldkicks-qa.vercel.app',STRIPE_MODE:'test',SOLDKICKS_CONNECT_DIRECT_SANDBOX:'enabled',
  SOLDKICKS_SINGLE_WINNER_SANDBOX:'enabled',SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET:secret,
  SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_test_syntheticTesting',SOLDKICKS_CONNECT_SANDBOX_SELLER:acct,
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'};
const origin='https://'+env.VERCEL_URL;
const card={id:pm,customer,type:'card'};
const metadata={sk_scope:'winner-charge-v1',sk_consent:consentId};
const session={id:sid,mode:'setup',status:'complete',livemode:false,customer,metadata,
  setup_intent:{usage:'off_session',status:'succeeded',customer,livemode:false,metadata,payment_method:card}};

async function exercise(t,{hold='approved',winner='approved',sameAccount=true,ambiguous=false,holdCancelTimeout=false,setupSession=session}={}){
  // Real isolated PostgreSQL via PGlite; Stripe objects and network are simulated.
  const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
  const db=new PGlite(); t.after(()=>db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema soldkicks_auction_qa; create table soldkicks_auction_qa.rounds(id uuid);
    create table public.marketplace_profiles(id uuid primary key);
    insert into public.marketplace_profiles values ('${buyer}'),('${seller}');`);
  const {readFile}=await import('node:fs/promises');
  await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-auction-winner-charge.sql',import.meta.url),'utf8'));
  await db.query(`insert into soldkicks_winner_qa.rounds(id,seller_id,seller_account,starts_at,ends_at,min_cents,increment_cents)
     values ($1,$2,$3,now()-interval '30 minutes',now()+interval '20 minutes',1000,100)`,[roundId,seller,acct]);
  await db.query(`insert into soldkicks_winner_qa.consents values ($1,$2,$3,$4,$5,'winner-charge-v1',now())`,[acct,buyer,customer,sid,consentId]);
  const counts={create:0,confirm:0,cancel:0};
  const seen=new Map();
  const scope=o=>assert.equal(o?.stripeAccount,acct);
  const clone=p=>structuredClone(p);
  const realSdk=new Stripe(env.SOLDKICKS_CONNECT_SANDBOX_KEY);
  class FakeStripe{
    webhooks=realSdk.webhooks;
    checkout={sessions:{retrieve:async(id,p,o)=>{scope(o);assert.equal(id,sid);return clone(setupSession);}}};
    accounts={retrieve:async id=>({id:sameAccount?id:'acct_wrongSeller',country:'US',charges_enabled:true,payouts_enabled:true,capabilities:{card_payments:'active'},
      controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}}})};
    paymentIntents={
      create:async(p,o)=>{scope(o);assert.match(o.idempotencyKey,/^sk-(ten|one)-create-/);counts.create++;
        const id=p.capture_method==='manual'?'pi_checkIntent':'pi_winnerIntent';
        assert.equal(p.transfer_data,undefined);
        if(p.capture_method==='manual'){assert.equal(p.amount,1000);assert.equal(p.application_fee_amount,undefined);}
        else {assert.equal(p.amount,1600);assert.equal(p.application_fee_amount,112);}
        const v={...p,id,livemode:false,status:'requires_payment_method',amount_received:0,amount_capturable:0,
          application_fee_amount:p.application_fee_amount??null};
        seen.set(id,v);return clone(v);},
      retrieve:async(id,p,o)=>{scope(o);return clone(seen.get(id));},
      confirm:async(id,p,o)=>{scope(o);assert.equal(p.off_session,true);assert.equal(p.payment_method,pm);
        assert.match(o.idempotencyKey,/^sk-(ten|one)-confirm-/);counts.confirm++;
        const current=seen.get(id), isHold=current.capture_method==='manual', behavior=isHold?hold:winner;
        current.payment_method=pm;
        if(behavior==='declined'){
          current.last_payment_error={code:'card_declined',decline_code:'insufficient_funds'};
          throw Object.assign(Error('Insufficient funds'),{type:'StripeCardError'});
        }
        if(behavior==='action')current.status='requires_action';
        else if(isHold) {current.status='requires_capture';current.amount_capturable=1000;}
        else {current.status='succeeded';current.amount_received=current.amount;if(ambiguous)throw Error('network timeout after payment');}
        return clone(current);},
      cancel:async(id,p,o)=>{scope(o);counts.cancel++;const current=seen.get(id);
        assert.notEqual(current.status,'succeeded');
        if(holdCancelTimeout&&id==='pi_checkIntent'&&counts.cancel===1)throw Error('Timeout before cancellation');
        current.status='canceled';current.amount_capturable=0;return clone(current);}
    };
  }
  const client=()=>({rpc:async(name,args)=>{
    assert.equal(name,'soldkicks_winner_charge_qa');
    try{const response=await db.query('select public.soldkicks_winner_charge_qa($1,$2::jsonb) as data',[args.op,JSON.stringify(args.arg)]);return response.rows[0];}
    catch(error){t.diagnostic(error.message);return {error};}
  }});
  function post(action,actor=buyer,override={}){
    return handleWinnerAuction(new Request(origin+'/api/sandbox/auction-winner-charge',{method:'POST',
      headers:{origin},body:JSON.stringify(action)}),{env,Stripe:FakeStripe,client,
        loadViewer:async()=>({id:actor,email_confirmed_at:'2026-12-06'}),...override});
  }
  const submit=(n,amountCents)=>post({type:'bid',roundId,bidId:uid(n),amountCents});
  const close=async()=>{await db.query("update soldkicks_winner_qa.rounds set ends_at=now()-interval '1 minute' where id=$1",[roundId]);
    return post({type:'winner',roundId},seller);};
  const state=async()=> (await db.query('select state,relist_id from soldkicks_winner_qa.rounds where id=$1',[roundId])).rows[0];
  const webhook=(intentId='pi_winnerIntent',eventType='payment_intent.succeeded',valid=true)=>{
    const payload=JSON.stringify({type:eventType,account:acct,livemode:false,data:{object:seen.get(intentId)}});
    const sig=realSdk.webhooks.generateTestHeaderString({payload,secret:valid?secret:'wrong'});
    return handleWinnerAuctionWebhook(new Request(origin+'/api/sandbox/auction-winner-charge/webhook',{method:'POST',
      headers:{'stripe-signature':sig},body:payload}),{env,Stripe:FakeStripe,client});
  };
  return {db,counts,seen,post,submit,close,state,webhook};
}
async function raises(x){
  for(const [i,amt] of [1000,1200,1400,1600].entries()){
    const r=await x.submit(i+10,amt);assert.equal(r.status,200);assert.equal((await r.json()).state,'accepted');
  }
  const replay=await x.submit(10,1000);assert.equal(replay.status,200);
  const regressive=await x.submit(20,1550);assert.equal(regressive.status,409);
  assert.deepEqual(x.counts,{create:1,confirm:1,cancel:1});
}
test('first bid checks $10 once, three raises never hold, winner pays exactly once, and signed replay never awards again',async t=>{
  const x=await exercise(t); await raises(x);
  assert.equal(x.seen.get('pi_checkIntent').amount_received,0);
  assert.equal(x.seen.get('pi_checkIntent').status,'canceled');
  assert.equal((await x.close()).status,202);
  assert.equal((await x.state()).state,'charging');
  assert.equal((await x.webhook(undefined,undefined,false)).status,400);
  assert.equal((await x.state()).state,'charging');
  assert.equal((await (await x.webhook()).json()).award,true);
  assert.equal((await (await x.webhook()).json()).award,false);
  assert.equal((await x.state()).state,'paid');
  assert.deepEqual(x.counts,{create:2,confirm:2,cancel:1});
});
test('declined $10 check blocks first bid and retry without creating a second hold',async t=>{
  const x=await exercise(t,{hold:'declined'});
  assert.equal((await x.submit(10,1000)).status,402);
  assert.equal((await x.submit(11,1200)).status,402);
  assert.deepEqual(x.counts,{create:1,confirm:1,cancel:1});
  assert.equal((await x.db.query('select count(*)::int as n from soldkicks_winner_qa.bids')).rows[0].n,0);
});
for(const winner of ['declined','action'])test('winning '+winner+' cancels then auto-relists one round and never awards',async t=>{
  const x=await exercise(t,{winner});await raises(x);
  const response=await x.close();assert.equal(response.status,200);
  const failure=await response.json();assert.equal(failure.state,'failed');assert.equal(failure.award,false);assert.ok(failure.relistId);
  const event=await x.webhook(undefined,'payment_intent.canceled');
  assert.equal((await event.json()).state,'duplicate');
  assert.equal((await x.db.query('select count(*)::int as n from soldkicks_winner_qa.rounds')).rows[0].n,2);
  assert.equal(x.seen.get('pi_winnerIntent').amount_received,0);
  assert.deepEqual(x.counts,{create:2,confirm:2,cancel:2});
});
test('timeout after Stripe succeeds does not relist or charge twice',async t=>{
  const x=await exercise(t,{ambiguous:true});await raises(x);
  await x.close();await x.close();assert.equal((await x.state()).state,'charging');
  assert.deepEqual(x.counts,{create:2,confirm:2,cancel:1});
  assert.equal((await (await x.webhook()).json()).award,true);
});
test('production and incomplete SetupIntent fail closed',async t=>{
  const x=await exercise(t,{setupSession:{...session,status:'open'}});
  assert.equal((await x.post({type:'setup',consent:'winner-charge-v1'},buyer,{env:{...env,VERCEL_ENV:'production'}})).status,404);
  assert.equal((await x.submit(10,1000)).status,409);
  assert.deepEqual(x.counts,{create:0,confirm:0,cancel:0});
});

test('21 bids by the same buyer authorize and cancel exactly one $10 check',async t=>{
  const x=await exercise(t);
  for(let i=0;i<=20;i++)assert.equal((await x.submit(i+30,1000+100*i)).status,200);
  assert.deepEqual(x.counts,{create:1,confirm:1,cancel:1});
  assert.equal((await x.db.query('select count(*)::int as n from soldkicks_winner_qa.bids')).rows[0].n,21);
});
test('auction cancellation prevents final charge',async t=>{
  const x=await exercise(t);await raises(x);
  assert.equal((await x.post({type:'cancel',roundId},seller)).status,200);
  await x.close();
  assert.equal((await x.state()).state,'canceled');
  assert.deepEqual(x.counts,{create:1,confirm:1,cancel:1});
});

test('uncertain $10 cancellation blocks bidding and round close releases the interrupted hold',async t=>{
  const x=await exercise(t,{holdCancelTimeout:true});
  assert.equal((await x.submit(10,1000)).status,202);
  assert.equal(x.seen.get('pi_checkIntent').status,'requires_capture');
  await x.close();
  assert.equal((await x.state()).state,'closed');
  assert.equal(x.seen.get('pi_checkIntent').status,'canceled');
  assert.deepEqual(x.counts,{create:1,confirm:1,cancel:2});
});
