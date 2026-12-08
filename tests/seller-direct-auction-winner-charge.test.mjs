import test from 'node:test';
import assert from 'node:assert/strict';
import Stripe from 'stripe';
import {assertDirectPreview} from '../scripts/seller-direct-preview-boundary.mjs';
import {handleWinnerAuction,handleWinnerAuctionWebhook,handleWinnerAuctionRoom,handleWinnerAuctionCron} from '../src/lib/seller-direct-auction-winner-charge.mjs';
import {retrieveSandboxWinnerReceipt} from '../src/lib/seller-direct-auction-winner-receipt.mjs';

const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const buyer=uid(1), seller=uid(2), roundId=uid(3), consentId=uid(4), roomId=uid(5), listingId=uid(6);
const otherBuyer=uid(7), otherCustomer='cus_otherBuyer', otherPm='pm_otherBuyer', otherSid='cs_test_otherBuyer';
const otherConsent=uid(8);
const acct='acct_testSeller', customer='cus_testBuyer', pm='pm_testBuyer', sid='cs_test_savedBuyer';
const secret='whsec_winnerSyntheticKey';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-auction-winner-charge',
  VERCEL_URL:'soldkicks-qa.vercel.app',STRIPE_MODE:'test',SOLDKICKS_CONNECT_DIRECT_SANDBOX:'disabled',
  SOLDKICKS_SINGLE_WINNER_SANDBOX:'enabled',SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET:secret,
  SOLDKICKS_CONNECT_SANDBOX_KEY:'sk_test_syntheticTesting',SOLDKICKS_CONNECT_SANDBOX_SELLER:acct,
  NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'};
const origin='https://'+env.VERCEL_URL;
const card={id:pm,customer,type:'card'};
const metadata={sk_scope:'winner-charge-v1',sk_consent:consentId};
const session={id:sid,mode:'setup',status:'complete',livemode:false,customer,metadata,
  setup_intent:{usage:'off_session',status:'succeeded',customer,livemode:false,metadata,payment_method:card}};

async function exercise(t,{hold='approved',winner='approved',sameAccount=true,ambiguous=false,holdCancelTimeout=false,winnerCancelTimeout=false,setupSession=session,orders=false}={}){
  // Real isolated PostgreSQL via PGlite; Stripe objects and network are simulated.
  const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
  const db=new PGlite(); t.after(()=>db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema soldkicks_auction_qa; create table soldkicks_auction_qa.rounds(id uuid);
    create table public.marketplace_profiles(id uuid primary key);
    create table public.live_streams(id uuid primary key, seller_id uuid, status text,pinned_listing_id uuid);
    create table public.sneaker_listings(id uuid primary key,seller_id uuid,listing_type text);
    insert into public.marketplace_profiles values ('${buyer}'),('${seller}'),('${otherBuyer}');`);
  const {readFile}=await import('node:fs/promises');
  await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-auction-winner-charge.sql',import.meta.url),'utf8'));
  await db.query(`insert into soldkicks_winner_qa.rounds(id,seller_id,seller_account,starts_at,ends_at,min_cents,increment_cents)
     values ($1,$2,$3,now()-interval '30 minutes',now()+interval '20 minutes',1000,100)`,[roundId,seller,acct]);
  await db.query(`insert into soldkicks_winner_qa.consents values ($1,$2,$3,$4,$5,'winner-charge-v1',now())`,[acct,buyer,customer,sid,consentId]);
  await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-auction-winner-room.sql',import.meta.url),'utf8'));
  await db.query('insert into public.live_streams values ($1,$2,$3,$4)',[roomId,seller,'live',listingId]);
  await db.query('insert into public.sneaker_listings values ($1,$2,$3)',[listingId,seller,'live_auction']);
  await db.query('insert into soldkicks_winner_qa.room_links values ($1,$2,$3)',[roomId,listingId,roundId]);
  const otherMeta={sk_scope:'winner-charge-v1',sk_consent:otherConsent};
  await db.query(`insert into soldkicks_winner_qa.consents values ($1,$2,$3,$4,$5,'winner-charge-v1',now())`,
    [acct,otherBuyer,otherCustomer,otherSid,otherConsent]);
  if(orders){
    // Use the actual order candidate, not a spy: if failed settlement creates
    // a paid/ship order or notification, PostgreSQL will make it observable.
    await db.exec(`create schema soldkicks_direct_qa;
      create table soldkicks_direct_qa.fixtures(id uuid);
      alter table public.sneaker_listings add column status text default 'active',
        add column is_official boolean default false, add column is_dropship boolean default false,
        add column model_name text default 'Sandbox QA Auction A', add column brand text default 'Test',
        add column us_size numeric default 10, add column size_system text default 'US',
        add column photo_urls text[] default array['test.webp'];
      create table public.orders(
        id uuid primary key default gen_random_uuid(), listing_id uuid not null references public.sneaker_listings,
        buyer_id uuid not null,seller_id uuid not null,amount_cents int,fee_cents int,stripe_account_id text,
        checkout_expires_at timestamptz,status text,shipping jsonb,checkout_buyer_name text,payment_livemode boolean,
        is_official boolean,is_dropship boolean,stripe_payment_intent_id text unique,stripe_session_id text,
        sneaker_title text,sneaker_size numeric,sneaker_size_system text,sneaker_photo text)`);
    await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-auction-winner-order-sandbox.sql',import.meta.url),'utf8'));
    await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-auction-winner-receipt-sandbox.sql',import.meta.url),'utf8'));
    const call=async(op,arg)=>(await db.query(
      'select public.soldkicks_winner_order_qa($1,$2::jsonb) as data',[op,JSON.stringify({roundId,sellerAccountId:acct,...arg})])).rows[0].data;
    assert.equal(await call('bind',{actorId:seller,listingId}),true);
    for(const [actorId,shippingConsent,name] of [[buyer,consentId,'Sandbox buyer'],[otherBuyer,otherConsent,'Sandbox other buyer']]){
      assert.equal(await call('shipping',{actorId,consentId:shippingConsent,shipping:{name,
        address:{line1:'14 Test Avenue',city:'Testville',state:'NY',postal_code:'11111',country:'US'}}}),true);
    }
  }
  const runtimeEnv=orders?{...env,SOLDKICKS_WINNER_QA_ORDERS:'enabled'}:env;
  const counts={create:0,confirm:0,cancel:0};
  const seen=new Map();
  const scope=o=>assert.equal(o?.stripeAccount,acct);
  const clone=p=>structuredClone(p);
  const realSdk=new Stripe(env.SOLDKICKS_CONNECT_SANDBOX_KEY);
  class FakeStripe{
    webhooks=realSdk.webhooks;
    checkout={sessions:{create:async(p,o)=>{
      scope(o);assert.equal(p.mode,'setup');assert.equal(p.customer,customer);
      return {id:'cs_test_ReplacementFixture',livemode:false,url:'https://checkout.stripe.com/test-fixture'};
    },retrieve:async(id,p,o)=>{scope(o);if(id===sid)return clone(setupSession);
      assert.equal(id,otherSid);
      return clone({...session,id:otherSid,customer:otherCustomer,metadata:otherMeta,
        setup_intent:{...session.setup_intent,customer:otherCustomer,metadata:otherMeta,
          payment_method:{id:otherPm,customer:otherCustomer,type:'card'}}});}}};
    accounts={retrieve:async id=>({id:sameAccount?id:'acct_wrongSeller',country:'US',charges_enabled:true,payouts_enabled:true,capabilities:{card_payments:'active'},
      controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}}})};
    paymentIntents={
      create:async(p,o)=>{scope(o);assert.match(o.idempotencyKey,/^sk-(ten|one)-create-/);counts.create++;
        const id=p.capture_method==='manual'?(p.customer===otherCustomer?'pi_otherCheck':'pi_checkIntent'):'pi_winnerIntent';
        assert.equal(p.transfer_data,undefined);
        if(p.capture_method==='manual'){assert.equal(p.amount,1000);assert.equal(p.application_fee_amount,undefined);}
        else {assert.equal(p.amount,1600);assert.equal(p.application_fee_amount,112);}
        const v={...p,id,livemode:false,status:'requires_payment_method',amount_received:0,amount_capturable:0,
          application_fee_amount:p.application_fee_amount??null};
        seen.set(id,v);return clone(v);},
      retrieve:async(id,p,o)=>{scope(o);return clone(seen.get(id));},
      confirm:async(id,p,o)=>{scope(o);assert.equal(p.off_session,true);assert.equal(p.payment_method,seen.get(id).customer===otherCustomer?otherPm:pm);
        assert.match(o.idempotencyKey,/^sk-(ten|one)-confirm-/);counts.confirm++;
        const current=seen.get(id), isHold=current.capture_method==='manual', behavior=isHold?hold:winner;
        current.payment_method=p.payment_method;
        if(behavior==='declined'){
          current.last_payment_error={code:'card_declined',decline_code:'insufficient_funds'};
          throw Object.assign(Error('Insufficient funds'),{type:'StripeCardError'});
        }
        if(behavior==='authentication_error'){
          current.last_payment_error={code:'authentication_required',decline_code:'authentication_required'};
          throw Object.assign(Error('Authentication required'),{type:'StripeCardError',code:'authentication_required'});
        }
        if(behavior==='action')current.status='requires_action';
        else if(isHold) {current.status='requires_capture';current.amount_capturable=1000;}
        else {current.status='succeeded';current.amount_received=current.amount;if(ambiguous)throw Error('network timeout after payment');}
        return clone(current);},
      cancel:async(id,p,o)=>{scope(o);counts.cancel++;const current=seen.get(id);
        assert.notEqual(current.status,'succeeded');
        if(holdCancelTimeout&&id==='pi_checkIntent'&&counts.cancel===1)throw Error('Timeout before cancellation');
        if(winnerCancelTimeout&&id==='pi_winnerIntent'&&counts.cancel===2)throw Error('Timeout before winner cancellation');
        current.status='canceled';current.amount_capturable=0;return clone(current);}
    };
  }
  const client=()=>({rpc:async(name,args)=>{
    assert.ok(['soldkicks_winner_charge_qa','soldkicks_winner_room_qa','soldkicks_winner_order_qa'].includes(name));
    try{const response=await db.query('select public.'+name+'($1,$2::jsonb) as data',[args.op,JSON.stringify(args.arg)]);return response.rows[0];}
    catch(error){t.diagnostic(error.message);return {error};}
  }});
  function post(action,actor=buyer,override={}){
    return handleWinnerAuction(new Request(origin+'/api/sandbox/auction-winner-charge',{method:'POST',
      headers:{origin},body:JSON.stringify(action)}),{env:runtimeEnv,Stripe:FakeStripe,client,
        loadViewer:async()=>({id:actor,email_confirmed_at:'2026-12-06'}),...override});
  }
  const submit=(n,amountCents,actor=buyer)=>post({type:'bid',roundId,bidId:uid(n),amountCents,...(orders?{roomId}:{})},actor);
  const close=async()=>{await db.query("update soldkicks_winner_qa.rounds set ends_at=now()-interval '1 minute' where id=$1",[roundId]);
    return post({type:'winner',roundId},seller);};
  const state=async()=> (await db.query('select state,relist_id from soldkicks_winner_qa.rounds where id=$1',[roundId])).rows[0];
  const webhook=(intentId='pi_winnerIntent',eventType='payment_intent.succeeded',valid=true)=>{
    const payload=JSON.stringify({id:'evt_testWinnerCharge',type:eventType,account:acct,livemode:false,data:{object:seen.get(intentId)}});
    const sig=realSdk.webhooks.generateTestHeaderString({payload,secret:valid?secret:'wrong'});
    return handleWinnerAuctionWebhook(new Request(origin+'/api/sandbox/auction-winner-charge/webhook',{method:'POST',
      headers:{'stripe-signature':sig},body:payload}),{env:runtimeEnv,Stripe:FakeStripe,client});
  };
  const room=actor=>handleWinnerAuctionRoom(new Request(origin+'/api/sandbox/auction-winner-charge?roomId='+roomId),
    {env:runtimeEnv,Stripe:FakeStripe,client,loadViewer:async()=>({id:actor,email_confirmed_at:'2026-12-06'})});
  const tick=(actor,round=roundId)=>post({type:'room_tick',roomId,roundId:round},actor);
  const expire=()=>db.query("update soldkicks_winner_qa.rounds set ends_at=now()-interval '1 minute' where id=$1",[roundId]);
  return {db,counts,seen,post,submit,close,state,webhook,room,tick,expire,
    cron:()=>handleWinnerAuctionCron({env:runtimeEnv,Stripe:FakeStripe,client})};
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

test('actual room clock can settle at zero only; failed payment rotates room, not video stream',async t=>{
  const x=await exercise(t,{winner:'declined'});await raises(x);
  assert.equal((await x.room(uid(99))).status,404);
  const initial=await (await x.room(buyer)).json();
  assert.equal(initial.roundId,roundId);assert.equal(initial.sellerId,undefined);assert.equal(initial.topCents,1600);
  assert.equal((await (await x.tick(buyer)).json()).state,'open');
  assert.deepEqual(x.counts,{create:1,confirm:1,cancel:1});
  await x.expire();
  assert.equal((await (await x.tick(buyer)).json()).state,'failed');
  const after=await (await x.room(buyer)).json();
  assert.equal(after.restarted,true);assert.notEqual(after.roundId,roundId);assert.equal(after.state,'open');
  assert.equal(after.roomId,roomId);assert.equal(after.listingId,listingId);
  // A delayed nudge from the old countdown must never affect the new round.
  const late=await x.tick(buyer);
  assert.equal(late.status,409);assert.equal((await late.json()).state,'stale_round');
  assert.deepEqual(x.counts,{create:2,confirm:2,cancel:2});
  assert.equal((await x.db.query('select status from public.live_streams')).rows[0].status,'live');
});
test('authenticated scheduler can close a mapped round with no browsers and no duplicate charge',async t=>{
  const x=await exercise(t);await raises(x);await x.expire();
  assert.equal((await (await x.cron()).json()).checked,1);
  assert.equal((await (await x.cron()).json()).checked,1);
  assert.equal((await (await x.webhook()).json()).award,true);
  assert.equal((await (await x.cron()).json()).checked,0);
  assert.deepEqual(x.counts,{create:2,confirm:2,cancel:1});
});

test('competing buyers each get one released check and only final highest bidder is charged',async t=>{
  const x=await exercise(t);
  for(const [n,cents,actor] of [[10,1000,buyer],[11,1200,otherBuyer],[12,1400,buyer],[13,1600,otherBuyer]])
    assert.equal((await x.submit(n,cents,actor)).status,200);
  assert.deepEqual(x.counts,{create:2,confirm:2,cancel:2});
  await x.close();
  assert.equal((await (await x.webhook()).json()).award,true);
  assert.equal(x.seen.get('pi_winnerIntent').customer,otherCustomer);
  assert.equal(x.seen.get('pi_winnerIntent').amount_received,1600);
  for(const ref of ['pi_checkIntent','pi_otherCheck']){
    assert.equal(x.seen.get(ref).status,'canceled');assert.equal(x.seen.get(ref).amount_received,0);
  }
  assert.deepEqual(x.counts,{create:3,confirm:3,cancel:2});
});

test('auction-only Preview does not enable fixed checkout and fails build on live or inert secrets',()=>{
 const configured={...env,RESEND_API_KEY:'disabled-soldkicks-direct-qa-no-mail',
   SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_test_syntheticKey',SUPABASE_SERVICE_ROLE_KEY:'sb_secret_synthetic'};
 assert.doesNotThrow(()=>assertDirectPreview(configured));
 for(const bad of [{SOLDKICKS_CONNECT_SANDBOX_KEY:'rk_live_wrongKey'},
   {SUPABASE_SERVICE_ROLE_KEY:'disabled-soldkicks-winner-qa-no-admin'},
   {SOLDKICKS_SINGLE_WINNER_WEBHOOK_SECRET:undefined},{LIVE_AUCTION_AUTOPAY_ENABLED:'true'}]){
   assert.throws(()=>assertDirectPreview({...configured,...bad}));
 }
});

test('card setup persists a provider session on the first attempt',async t=>{
  const x=await exercise(t);
  const res=await x.post({type:'setup',consent:'winner-charge-v1'});
  assert.equal(res.status,200);
  assert.match((await res.json()).url,/^https:\/\/checkout\.stripe\.com/);
  const row=(await x.db.query('select session_id from soldkicks_winner_qa.consents where buyer_id=$1',[buyer])).rows[0];
  assert.equal(row.session_id,'cs_test_ReplacementFixture');
});

test('Stripe off-session authentication error retried after a cancellation timeout never recharges or relists early',async t=>{
  const x=await exercise(t,{winner:'authentication_error',winnerCancelTimeout:true});
  await raises(x);await x.expire();
  const pending=await x.tick(buyer);
  assert.equal(pending.status,202);
  assert.equal((await x.state()).state,'charging');
  assert.equal((await x.state()).relist_id,null);
  assert.equal(x.seen.get('pi_winnerIntent').last_payment_error.code,'authentication_required');
  assert.equal((await (await x.webhook(undefined,'payment_intent.payment_failed')).json()).received,true);
  assert.equal((await x.state()).state,'charging');
  assert.equal((await (await x.tick(buyer)).json()).state,'failed');
  assert.equal((await (await x.webhook(undefined,'payment_intent.canceled')).json()).state,'duplicate');
  assert.equal((await (await x.room(buyer)).json()).state,'open');
  assert.equal((await x.db.query('select count(*)::int as n from soldkicks_winner_qa.rounds')).rows[0].n,2);
  assert.equal((await x.db.query('select status from public.live_streams')).rows[0].status,'live');
  assert.equal(x.seen.get('pi_winnerIntent').amount_received,0);
  assert.deepEqual(x.counts,{create:2,confirm:2,cancel:3});
});


for(const [winner,errorField,errorValue] of [
  ['declined','decline_code','insufficient_funds'],
  ['authentication_error','code','authentication_required'],
])test(`order-enabled room: released card check then ${errorValue} blocks fulfillment and relists once`,async t=>{
  const x=await exercise(t,{orders:true,winner,winnerCancelTimeout:true});
  await raises(x);
  const hold=x.seen.get('pi_checkIntent');
  assert.equal(hold.status,'canceled');assert.equal(hold.amount,1000);
  assert.equal(hold.amount_received,0);assert.equal(hold.amount_capturable,0);
  await x.expire();
  assert.equal((await x.tick(buyer)).status,202);
  const intent=x.seen.get('pi_winnerIntent');
  assert.equal(intent.payment_method,hold.payment_method);assert.equal(intent.customer,hold.customer);
  assert.equal(intent.last_payment_error[errorField],errorValue);
  assert.equal((await x.state()).state,'charging');
  assert.equal((await x.state()).relist_id,null);
  assert.equal((await x.webhook(undefined,'payment_intent.payment_failed',false)).status,400);
  assert.equal((await (await x.webhook(undefined,'payment_intent.payment_failed')).json()).received,true);
  assert.equal((await x.state()).relist_id,null);
  const settled=await (await x.tick(buyer)).json();
  assert.equal(settled.state,'failed');assert.equal(settled.award,false);
  assert.equal(intent.status,'canceled');
  assert.equal(intent.amount_received,0);assert.equal(intent.amount_capturable,0);
  for(let n=0;n<2;n++){
    const event=await (await x.webhook(undefined,'payment_intent.canceled')).json();
    assert.equal(event.state,'duplicate');assert.notEqual(event.award,true);
  }
  const next=await (await x.room(buyer)).json();
  assert.equal(next.roundId,settled.relistId);assert.notEqual(next.roundId,roundId);
  assert.equal(next.state,'open');assert.equal(next.roomId,roomId);assert.equal(next.listingId,listingId);
  assert.equal((await x.db.query('select status from public.live_streams')).rows[0].status,'live');
  assert.equal((await x.db.query('select status from public.sneaker_listings')).rows[0].status,'active');
  assert.deepEqual((await x.db.query('select round_id from soldkicks_winner_qa.order_fixtures where active')).rows,
    [{round_id:next.roundId}]);
  for(const table of ['public.orders','soldkicks_winner_qa.paid_orders','soldkicks_winner_qa.notice_outbox'])
    assert.equal((await x.db.query('select count(*)::int as n from '+table)).rows[0].n,0);
  assert.equal((await x.db.query('select count(*)::int as n from soldkicks_winner_qa.rounds')).rows[0].n,2);
  assert.deepEqual(x.counts,{create:2,confirm:2,cancel:3});
});

test('two buyers on the order-enabled room clock: release both holds, signed replay creates one paid order and preserves live room',async t=>{
  const x=await exercise(t,{orders:true});
  for(const [n,cents,actor] of [[100,1000,buyer],[101,1200,otherBuyer],[102,1400,buyer],[103,1600,otherBuyer]]){
    const res=await x.submit(n,cents,actor);
    assert.equal(res.status,200);assert.equal((await res.json()).state,'accepted');
  }
  assert.deepEqual(x.counts,{create:2,confirm:2,cancel:2});
  assert.equal((await (await x.tick(buyer)).json()).state,'open');
  for(const id of ['pi_checkIntent','pi_otherCheck']){
    const hold=x.seen.get(id);
    assert.equal(hold.status,'canceled');assert.equal(hold.amount,1000);
    assert.equal(hold.amount_received,0);assert.equal(hold.amount_capturable,0);
  }
  await x.expire();
  assert.equal((await x.tick(buyer)).status,202);
  assert.equal((await x.tick(otherBuyer)).status,202);
  assert.equal((await (await x.cron()).json()).checked,1);
  assert.equal((await x.db.query('select count(*)::int as n from public.orders')).rows[0].n,0);
  assert.equal((await x.webhook(undefined,undefined,false)).status,400);
  const paid=await (await x.webhook()).json();
  const replay=await (await x.webhook()).json();
  assert.equal(paid.award,true);assert.equal(replay.award,false);assert.equal(paid.orderId,replay.orderId);
  assert.deepEqual((await x.db.query('select buyer_id,amount_cents,fee_cents,status from public.orders')).rows,
    [{buyer_id:otherBuyer,amount_cents:1600,fee_cents:112,status:'awaiting_shipment'}]);
  assert.equal(x.seen.get('pi_winnerIntent').customer,otherCustomer);
  assert.deepEqual(x.counts,{create:3,confirm:3,cancel:2});
  assert.equal((await x.db.query('select status from public.live_streams')).rows[0].status,'live');
  const order=(await x.db.query('select * from public.orders where id=$1',[paid.orderId])).rows[0];
  const lookup=async actor=>(await x.db.query('select public.soldkicks_winner_order_receipt_qa($1,$2) as data',[paid.orderId,actor])).rows[0].data;
  assert.equal(await lookup(buyer),null);
  assert.equal(await lookup(seller),null);
  const receipt='https://pay.stripe.com/receipts/payment/test-Rehearsal_1';
  const proof={...x.seen.get('pi_winnerIntent'),latest_charge:{id:'ch_testRehearsal',object:'charge',
    livemode:false,status:'succeeded',currency:'usd',payment_intent:'pi_winnerIntent',paid:true,captured:true,
    amount:1600,amount_captured:1600,receipt_url:receipt}};
  assert.equal(await retrieveSandboxWinnerReceipt({order,viewerId:otherBuyer,configuredSeller:acct,
    binding:await lookup(otherBuyer),retrieve:async (intent,params,opts)=>{
      assert.equal(intent,'pi_winnerIntent');assert.deepEqual(params.expand,['latest_charge']);assert.equal(opts.stripeAccount,acct);
      return proof;
    }}),receipt);
  assert.equal((await x.db.query('select count(*)::int as n from soldkicks_winner_qa.notice_outbox')).rows[0].n,2);
});
