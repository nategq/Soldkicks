import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const fixture=name=>readFile(new URL(name,import.meta.url),'utf8');
const sql=name=>fixture('../supabase/release-candidates/soldkicks-live-direct-auction-'+name+'.sql');

test('durable paid handoff atomically creates exactly one fixture order and paired notices',async t=>{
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
  await db.exec(await sql('order-handoff'));await db.exec(await sql('terminal-entry'));
  const first=id(1),second=id(2),third=id(3),buyer=id(4),seller=id(5);
  const address={name:'Sandbox buyer',address:{line1:'1 Test Avenue',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
  const rpc=async(sql,args)=>(await db.query(sql,args)).rows[0].v;
  const count=async table=>(await db.query('select count(*)::int as n from '+table)).rows[0].n;
  const seal=(round,claim,b=buyer,ship=address)=>rpc('select public.soldkicks_auction_seal_winner_shipping($1,$2,$3,$4,$5) as v',[round,claim,b,id(11),ship]);
  const apply=round=>rpc('select public.soldkicks_auction_apply_paid_handoff($1) as v',[round]);
  const receipt=(order,actor)=>rpc('select public.soldkicks_auction_buyer_receipt_evidence($1,$2) as v',[order,actor]);
  const record=(round,claim,event,intent,action)=>rpc('select public.soldkicks_auction_consume_verified_terminal($1,$2,$3,$4,$5) as v',[round,claim,event,intent,action]);
  for(const [i,round] of [[0,first],[1,second],[2,third]]){
    const listing=id(20+i),claim=id(30+i),intent='pi_SyntheticIntent'+i;
    await db.query("insert into public.sneaker_listings values($1,$2,'live_auction','active',false,false,'Dunk','Fixture',10,'US',array['shoe.webp'])",[listing,seller]);
    await db.query(`insert into soldkicks_auction_direct.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,opened_at,closes_at,state)
      values($1,$2,$3,$4,'acct_FixtureSeller',now()-interval '10 s',now()-interval '1 s','claimed')`,[round,id(40+i),listing,seller]);
    await db.query(`insert into soldkicks_auction_direct.claims(round_id,bid_id,claim_key,consent_id,buyer_id,seller_id,seller_account,amount_cents)
      values($1,$2,$3,$4,$5,$6,'acct_FixtureSeller',1600)`,[round,id(50+i),claim,id(11),buyer,seller]);
    assert.equal(await seal(round,claim,seller),false);
    assert.equal(await seal(round,claim,buyer,{...address,extra:'no'}),false);
    if(i===0)assert.equal(await seal(round,claim),true);
    const reserved=await rpc('select public.soldkicks_auction_reserve_provider_lane($1,$2,$3,$4,$5) as v',
      [round,claim,'create','soldkicks-auction-v1-create-'+String(i).repeat(64),null]);
    assert.equal(reserved,true);
    assert.equal(await seal(round,claim,buyer,{...address,name:'Too late'}),false);
    assert.equal(await rpc('select public.soldkicks_auction_bind_provider_intent($1,$2,$3) as v',[round,claim,intent]),true);
    if(i>0)assert.equal(await record(round,claim,'evt_SyntheticEvent'+i,intent,i===2?'zero_capture_relist':'paid_order'),i===2?'applied':'review');
  }
  assert.equal((await apply(second)).outcome,'unavailable'); // no pre-charge address
  assert.equal((await apply(third)).outcome,'unavailable'); // verified zero capture
  assert.equal(await count('public.orders'),0);
  await db.exec("alter table soldkicks_auction_direct.order_notice_handoffs add constraint fixture_fail_notice check(kind<>'seller-new-sale')");
  const consumeFirst=()=>record(first,id(30),'evt_SyntheticEvent0','pi_SyntheticIntent0','paid_order');
  await assert.rejects(consumeFirst(),/check constraint/);
  assert.equal(await count('soldkicks_auction_direct.terminal_handoffs'),1);
  assert.equal(await count('soldkicks_auction_direct.terminal_events'),1);
  for(const table of ['public.orders','soldkicks_auction_direct.canonical_orders','soldkicks_auction_direct.order_notice_handoffs']){
    assert.equal(await count(table),0);
  }
  assert.equal((await db.query('select status from public.sneaker_listings where id=$1',[id(20)])).rows[0].status,'active');
  await db.exec('alter table soldkicks_auction_direct.order_notice_handoffs drop constraint fixture_fail_notice');
  assert.deepEqual((await Promise.all([consumeFirst(),consumeFirst(),consumeFirst()])).sort(),['applied','duplicate','duplicate']);
  const {orderId}=await apply(first);
  assert.equal((await receipt(orderId,buyer)).intentId,'pi_SyntheticIntent0');
  assert.equal(await receipt(orderId,seller),null);
  assert.equal(await receipt(orderId,id(99)),null);
  assert.deepEqual((await db.query('select buyer_id,seller_id,amount_cents,fee_cents,status,payment_livemode,is_official from public.orders')).rows,
    [{buyer_id:buyer,seller_id:seller,amount_cents:1600,fee_cents:112,status:'awaiting_shipment',payment_livemode:true,is_official:false}]);
  assert.deepEqual((await db.query('select kind,recipient_id from soldkicks_auction_direct.order_notice_handoffs order by kind')).rows,
    [{kind:'buyer-order-paid',recipient_id:buyer},{kind:'seller-new-sale',recipient_id:seller}]);
  assert.equal((await db.query('select status from public.sneaker_listings where id=$1',[id(20)])).rows[0].status,'sold');
  await db.exec('set role authenticated');
  await assert.rejects(apply(first),/permission denied/);
  await assert.rejects(consumeFirst(),/permission denied/);
  await assert.rejects(receipt(orderId,buyer),/permission denied/);
});
