import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

const sql=(path)=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');
const id=(n)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const schema='soldkicks_buy_now_live_beta';
const oregon={name:'Fixture Buyer',address:{line1:'123 Fixture Way',city:'Portland',state:'OR',country:'US',postal_code:'97201'}};
const alternate={...oregon,address:{...oregon.address,line1:'912 Fixture Way'}};

test('live database mount is closed, atomic, capped and isolated from Sandbox and Official Drops', async()=>{
  const db=new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.marketplace_profiles (id uuid primary key);
      create table public.sneaker_listings (
        id uuid primary key,seller_id uuid not null references public.marketplace_profiles(id),
        brand text not null default 'Fixture',model_name text not null default 'Test',
        price_cents integer not null default 25000,status text not null default 'active',
        is_official boolean not null default false,is_dropship boolean not null default false,
        listing_type text not null default 'buy_now',listing_group_id uuid,storefront_duration_seconds integer,
        product_category text not null default 'sneakers',stream_id uuid,ends_at timestamptz,high_bidder_id uuid,
        buy_now_cents integer,live_auto_payment boolean not null default false,moderated_at timestamptz
      );
      create table public.orders(id uuid primary key default gen_random_uuid(),listing_id uuid);
      create function public.marketplace_user_trade_restricted(p_user uuid) returns boolean
      language sql stable as $$select false$$;
      create function public.marketplace_listing_allows_new_trade(p_listing uuid,p_buyer uuid) returns boolean
      language sql stable as $$select exists(select 1 from public.sneaker_listings where id=p_listing and moderated_at is null)$$;
    `);
    await db.exec(await sql('migrations/20261212150000_ordinary_buy_now.sql'));

    await db.exec(await sql('migrations/20261212173455_ordinary_beta_ship_to.sql'));
    await db.exec(await sql('release-candidates/soldkicks-ordinary-buy-now-live-beta.sql'));
    for (const n of [1,2,3,4,5,8,9]) {
      await db.query('insert into public.marketplace_profiles values($1)',[id(n)]);
      if(n<8)await db.query("insert into public.ordinary_buy_now_sellers(user_id,stripe_account_id,terms_version,livemode,ready) values($1,$2,'fixture',$3,true)",[id(n),'acct_fixture'+n,n!==5]);
    }
    await db.exec('grant select, insert, update on public.sneaker_listings to service_role; grant select on public.marketplace_profiles to service_role; set role service_role');
    for (const [n,seller,price,ordinary] of [[11,1,25000,true],[12,1,500,true],[13,2,25000,true],[14,3,25000,true],[15,4,500,true],[16,1,25001,true],[17,5,30000,true],[18,4,500,false]]) {
      await db.query('insert into public.sneaker_listings(id,seller_id,price_cents,ordinary_buy_now,is_official) values($1,$2,$3,$4,$5)',[id(n),id(seller),price,ordinary,!ordinary]);
    }
    await db.exec('reset role');
    const asService=async(action)=>{
      await db.exec('set role service_role');
      try{return await action();}finally{await db.exec('reset role');}
    };
    const reserve=(n,buyer=8,address=oregon)=>asService(async()=>(await db.query('select id,total_cents,beta_ship_to from public.reserve_ordinary_buy_now_live_beta($1,$2,$3)',[id(n),id(buyer),address])).rows[0]);
    const count=async()=>Number((await db.query('select count(*) from public.ordinary_buy_now_orders where livemode')).rows[0].count);
    await assert.rejects(reserve(11), /unavailable/);
    const approve=async(buyer,address,enabled=true,expired=false)=>db.query(
      `insert into ${schema}.buyer_destinations(buyer_id,ship_to,evidence_reference,verified_at,expires_at,enabled)
        values($1,$2,gen_random_uuid(),now()-interval '2 days',now()+case when $4 then interval '-1 day' else interval '1 day' end,$3)`,
      [id(buyer),address,enabled,expired]);
    await assert.rejects(approve(8,{...oregon,address:{...oregon.address,postal_code:'10001'}}),/check constraint/);
    await approve(8,oregon);
    // Separately approved buyer verifies a different buyer cannot reuse the pending checkout.
    await approve(9,oregon);
    await assert.rejects(reserve(11), /unavailable/, 'an approved address does not open paused checkout');
    assert.equal(await count(),0);
    await asService(async()=>{
      await assert.rejects(db.query('select * from public.reserve_ordinary_buy_now($1,$2,true)',[id(11),id(8)]), /unavailable/);
      await assert.rejects(db.query('select * from '+schema+'.controls'), /permission denied/);
      await assert.rejects(db.query('select * from '+schema+'.buyer_destinations'), /permission denied/);
      await assert.rejects(db.query('select * from public.reserve_ordinary_buy_now_live_beta($1,$2)',[id(11),id(8)]),/does not exist/);
      assert.equal((await db.query('select livemode from public.reserve_ordinary_buy_now($1,$2,false)',[id(17),id(8)])).rows[0].livemode,false);
    });
    await db.exec('set role authenticated');
    try{await assert.rejects(db.query('select * from public.reserve_ordinary_buy_now_live_beta($1,$2,$3)',[id(11),id(8),oregon]),/permission denied/);}
    finally{await db.exec('reset role');}
    await db.query('insert into public.orders(listing_id) values($1)',[id(18)]);
    await db.exec('update '+schema+'.controls set intake_open=true,max_platform_open_cents=50000');
    for(const n of [1,2,3])await db.query('insert into '+schema+'.invites values($1,$2,true)',[id(n),'acct_fixture'+n]);
    await assert.rejects(reserve(15), /unavailable/);
    await assert.rejects(reserve(16), /unavailable/);
    await assert.rejects(reserve(11,8,alternate),/unavailable/,'another OR street is not authorized');
    await assert.rejects(reserve(11,8,{...oregon,address:{...oregon.address,state:'WA'}}),/unavailable/);
    await db.query(`update ${schema}.buyer_destinations set enabled=false where buyer_id=$1`,[id(8)]);
    await assert.rejects(reserve(11),/unavailable/,'revoked approval cannot reserve');
    await db.query(`update ${schema}.buyer_destinations set enabled=true,expires_at=now()-interval '1 day' where buyer_id=$1`,[id(8)]);
    await assert.rejects(reserve(11),/unavailable/,'expired approval cannot reserve');
    await db.query(`update ${schema}.buyer_destinations set expires_at=now()+interval '1 day' where buyer_id=$1`,[id(8)]);
    const first=await reserve(11);
    assert.deepEqual(first.beta_ship_to,oregon);
    await assert.rejects(db.query('update public.ordinary_buy_now_orders set beta_ship_to=$2 where id=$1',[first.id,alternate]),/cannot be changed/);
    await asService(async()=>{
      assert.equal((await db.query('select public.ordinary_buy_now_live_beta_authorized($1,$2,$3) ok',[first.id,id(8),alternate])).rows[0].ok,false);
      assert.equal((await db.query('select public.ordinary_buy_now_live_beta_authorized($1,$2,$3) ok',[first.id,id(8),oregon])).rows[0].ok,true);
    });
    assert.equal((await reserve(11)).id,first.id);
    await assert.rejects(reserve(11,9), /in progress/);
    await assert.rejects(reserve(12), /unavailable/);
    const second=await reserve(13); await assert.rejects(reserve(14), /unavailable/);
    assert.equal(await count(),2);
    const tag='skord_'+'a'.repeat(32), reference='b'.repeat(64);
    for(const [order,n] of [[first,1],[second,2]])await db.query(
      `update public.ordinary_buy_now_orders set state='paid',session_started_at=now()-interval '1 hour',
      session_id=$2,intent_id=$3,charge_id=$4,paid_at=now()-interval '55 min',shipping=beta_ship_to where id=$1`,
      [order.id,'cs_live_fixture'+n,'pi_fixture'+n,'ch_fixture'+n]);
    await db.query(`update public.ordinary_buy_now_orders set tracking_tag=$2,tracking_number='123456789',
      carrier_code=21051,registered_at=now()-interval '50 min',pickup_at=now()-interval '40 min' where id=$1`,[first.id,tag]);
    const delivery=(charge)=>asService(async()=>(await db.query(
      "select public.ordinary_buy_now_live_beta_delivery($1,$2,$3,21051,now()-interval '30 min',$4) ok",[first.id,charge,tag,reference])).rows[0].ok);
    assert.equal(await delivery('ch_wrong'),false);
    await assert.rejects(reserve(14), /unavailable/, 'pickup cannot free capacity');
    assert.equal(await delivery('ch_fixture1'),true);
    const third=await reserve(14);
    assert.equal((await reserve(14)).id,third.id);
    const refund=(amount,disputed)=>asService(async()=>(await db.query(
      "select public.ordinary_buy_now_live_beta_full_refund($1,'acct_fixture2','ch_fixture2',$2,'evt_fixture2',$3) ok",
      [second.id,amount,disputed])).rows[0].ok);
    await db.query("update public.ordinary_buy_now_orders set hold_reason='refund-review' where id=$1",[second.id]);
    assert.equal(await refund(24999,false),false);
    assert.equal(await refund(25000,true),false);
    assert.equal(await refund(25000,false),true);
    assert.equal(await refund(25000,false),true,'exact replay is idempotent');
    await db.query("update public.ordinary_buy_now_orders set hold_reason='dispute-review' where id=$1",[first.id]);
    await assert.rejects(reserve(12), /unavailable/, 'a later dispute reopens delivered order exposure');
    await db.query("update public.ordinary_buy_now_orders set hold_reason='dispute-review' where id=$1",[second.id]);
    assert.equal(await refund(25000,false),false, 'a dispute cannot be cleared by replaying a refund');
    assert.equal(await count(),3);
    await db.exec('update '+schema+'.controls set intake_open=false');
    await db.exec('update '+schema+'.buyer_destinations set enabled=false');
    await assert.rejects(reserve(14), /unavailable/);
    await asService(async()=>{
      const a=await db.query('select public.ordinary_buy_now_live_beta_attested($1) as ok',[first.id]);
      assert.equal(a.rows[0].ok,true);
    });
  } finally {await db.close();}
});

test('live checkout entrypoint fails closed on missing admission and calls no Stripe writes',async()=>{
  const require=createRequire(import.meta.url);
  const route=await readFile(new URL('../src/app/api/ordinary-buy-now/checkout/route.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(route,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const calls=[];
  class RequestError extends Error{constructor(message,status){super(message);this.status=status;}}
  const seller=id(1),buyer=id(8),reservation=id(99),listing=id(11);
  let missing=true,validAddress=false;
  const from=()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{seller_id:seller}})});
  const db={from,rpc:(name,args)=>{
    calls.push(name);
    assert.equal(args.p_ship_to,oregon);
    if(name==='reserve_ordinary_buy_now_live_beta')return {single:async()=>missing
      ?{error:{code:'PGRST202'}}:{data:{id:reservation,buyer_id:buyer,state:'reserved',livemode:true}}};
    if(name==='ordinary_buy_now_live_beta_authorized')return Promise.resolve({data:false});
    throw Error('unexpected RPC');
  }};
  const mocks={
    '@/lib/ordinary-buy-now-cap-rehearsal':{ordinaryBuyNowCapRehearsal:()=>false},
    '@/lib/ordinary-beta-shipping':{ordinaryBetaShipTo:{safeParse:()=>({success:true,data:oregon})},ordinaryOregonPilotShipTo:()=>validAddress},
    '@/lib/ordinary-buy-now-onboarding':{ordinaryCheckoutIntakePaused:()=>false},
    '@/lib/server':{admin:()=>db,RequestError,endpoint:x=>x,requireListingTradeAccess:async()=>{}},
    '@/lib/ordinary-buy-now-runtime':{ordinaryRuntime:async()=>({
      livemode:true,origin:'https://soldkicks.com',
      get stripe(){calls.push('stripe');throw Error('Stripe must not be accessed');},
    }),ordinaryActor:async()=>({id:buyer}),ordinaryCanList:async()=>true},
    '@/lib/ordinary-buy-now-payments':{},
  };
  const exports={};
  vm.runInNewContext(compiled,{exports,require:(x)=>mocks[x]??require(x),Request,URL,process:{env:{}}});
  const request=()=>new Request('https://soldkicks.com/api/ordinary-buy-now/checkout',{method:'POST',headers:{origin:'https://soldkicks.com'},body:JSON.stringify({listingId:listing,shipTo:{}})});
  await assert.rejects(exports.POST(request()),e=>e.status===400);
  assert.deepEqual(calls,[]);
  validAddress=true;
  await assert.rejects(exports.POST(request()),e=>e.status===503);
  assert.deepEqual(calls.splice(0),['reserve_ordinary_buy_now_live_beta']);
  missing=false;
  await assert.rejects(exports.POST(request()),e=>e.status===409);
  assert.deepEqual(calls,['reserve_ordinary_buy_now_live_beta','ordinary_buy_now_live_beta_authorized']);
});
