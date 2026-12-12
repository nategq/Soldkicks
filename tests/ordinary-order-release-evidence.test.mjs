import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {ordinaryHistoricalPickupEvidence} from '../src/lib/ordinary-carrier-history.ts';
import {PGlite} from '@electric-sql/pglite';

const load=(name)=>readFile(new URL(name,import.meta.url),'utf8');
const candidate=await load('../supabase/release-candidates/ordinary-order-release-evidence.sql');
const base=await load('../supabase/migrations/20261212150000_ordinary_buy_now.sql');
const noTransfers=await load('../supabase/migrations/20261212152000_ordinary_buy_now_no_transfers.sql');
const shipping=await load('../supabase/migrations/20261212173455_ordinary_beta_ship_to.sql');
const seller='10000000-0000-4000-8000-000000000001';
const buyer='20000000-0000-4000-8000-000000000001';
const order=(n)=>`30000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const address={name:'Fixture Buyer',address:{line1:'1 Fixture Way',city:'Newark',state:'NJ',postal_code:'07101',country:'US'}};
const read=async(db)=> (await db.query('select order_id,evidence_state,release_authorized from public.ordinary_order_release_evidence order by order_id')).rows;

test('sandbox evidence stays per order and never authorizes money movement',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.marketplace_profiles (id uuid primary key);
      create table public.sneaker_listings(
        id uuid primary key,seller_id uuid not null,price_cents integer,
        brand text,model_name text,is_official boolean,is_dropship boolean,listing_type text,listing_group_id uuid,
        storefront_duration_seconds integer,product_category text,stream_id uuid,ends_at timestamptz,
        high_bidder_id uuid,buy_now_cents integer,live_auto_payment boolean,status text
      );
      create table public.orders (id uuid primary key,listing_id uuid);
      create function public.marketplace_user_trade_restricted(uuid) returns boolean language sql as $$select false$$;
      create function public.marketplace_listing_allows_new_trade(uuid,uuid) returns boolean language sql as $$select true$$;
      insert into public.marketplace_profiles values ('${seller}'),('${buyer}');
    `);
    await db.exec(base);
    await db.exec(noTransfers);
    await db.exec(shipping);
    await db.exec(candidate);
    await db.exec(`insert into public.ordinary_buy_now_sellers(user_id,stripe_account_id,terms_version,livemode,ready)
      values ('${seller}','acct_fixture','fixture',false,true)`);
    const insert=async(n,{live=false,paid=true,shipped=false,legacy=false}={})=>{
      await db.query(`insert into public.ordinary_buy_now_orders
        (id,listing_id,buyer_id,seller_id,destination,total_cents,livemode,title,state,session_started_at,session_id,
           intent_id,charge_id,paid_at,beta_ship_to,shipping,tracking_number,carrier_code,tracking_tag,registered_at)
        values($1,$1,$2,$3,'acct_fixture',2000,$4,'Fixture',$5,
           case when not $6::boolean then null else now()-interval '12 days' end,$7,$8,$9,
           case when not $6::boolean then null else now()-interval '11 days' end,$10,$11,$12,$13,$14,
           case when $15::boolean then now()-interval '10 days' else null end)`,
      [order(n),buyer,seller,live,paid?'paid':'void',paid,paid?`cs_${live?'live':'test'}_fixture${n}`:null,
        paid?`pi_fixture${n}`:null,paid?`ch_fixture${n}`:null,legacy?null:address,paid?address:null,
        shipped?`TRACK${n}`:null,shipped?1:null,shipped?`skord_${String(n).padStart(32,'0')}`:null,shipped]);
    };
    await insert(1,{shipped:true});
    await insert(2,{shipped:true});
    await insert(3,{paid:false});
    await insert(4,{live:true});
    await insert(5,{legacy:true});
    // Signed fixture simulates a pickup webhook that arrives after delivery.
    // This guarded write is test-only; no app route or provider is invoked.
    const key='fixture-only';
    const loadOrder=async(n)=>(await db.query(`select id,state,hold_reason,charge_id,intent_id,
      tracking_tag,tracking_number,carrier_code,paid_at,registered_at,pickup_at
      from public.ordinary_buy_now_orders where id=$1`,[order(n)])).rows[0];
    const fixtureNow=Date.now();
    const fixtureEvent=async(n)=>{
      const o=await loadOrder(n);
      const pickup=new Date(fixtureNow-120000).toISOString();
      const delivered=new Date(fixtureNow-60000).toISOString();
      const raw=Buffer.from(JSON.stringify({event:'TRACKING_UPDATED',data:{
        tag:o.tracking_tag,number:o.tracking_number,carrier:o.carrier_code,track_info:{
          latest_status:{status:'Delivered',sub_status:'Delivered_Other'},
          latest_event:{stage:'Delivered',sub_status:'Delivered_Other',time_utc:delivered},
          tracking:{providers:[{provider:{key:o.carrier_code},events:[
            {stage:'InTransit',sub_status:'InTransit_PickedUp',time_utc:pickup},
          ]}]},
        },
      }}));
      return {raw,sign:createHash('sha256').update(raw).update('/').update(key).digest('hex')};
    };
    const evaluate=(o,{raw,sign})=>ordinaryHistoricalPickupEvidence(raw,sign,key,{
      token:o.tracking_tag,trackingNumber:o.tracking_number,carrierCode:o.carrier_code,
      state:o.state,holdReason:o.hold_reason,recordedPickupAt:o.pickup_at&&Date.parse(o.pickup_at),
      paidAt:Date.parse(o.paid_at),registeredAt:Date.parse(o.registered_at),
    },fixtureNow);
    const record=(o,e)=>db.query(`update public.ordinary_buy_now_orders set pickup_at=$2
      where id=$1 and livemode is false and state='paid' and hold_reason is null and pickup_at is null
        and charge_id=$3 and intent_id=$4 and tracking_tag=$5 and tracking_number=$6
        and carrier_code=$7 and paid_at=$8 and registered_at=$9
        and $2>=registered_at and $2<=statement_timestamp()
      returning id`,[o.id,new Date(e.occurredAt).toISOString(),o.charge_id,o.intent_id,o.tracking_tag,
        o.tracking_number,o.carrier_code,o.paid_at,o.registered_at]);
    const [first,second,event1,event2]=await Promise.all([loadOrder(1),loadOrder(2),fixtureEvent(1),fixtureEvent(2)]);
    const e1=evaluate(first,event1),e2=evaluate(second,event2);
    assert.ok(e1&&e2);
    assert.equal(evaluate(second,event1),null);
    assert.equal(evaluate(first,event2),null);
    const outcomes=await Promise.all([record(first,e1),record(first,e1)]);
    assert.deepEqual(outcomes.map(x=>x.rows.length).sort(),[0,1]);
    const before=await read(db);
    assert.deepEqual(before.map(x=>x.evidence_state),['pickup_recorded','awaiting_pickup','canceled','shipping_review']);
    assert.ok(before.every(x=>x.release_authorized===false));
    assert.equal((await record(first,e1)).rows.length,0);
    assert.deepEqual(await read(db),before);
    await db.query(`update public.ordinary_buy_now_orders set hold_reason='refund-review' where id=$1`,[order(1)]);
    await db.query(`update public.ordinary_buy_now_orders set hold_reason='dispute-review' where id=$1`,[order(2)]);
    assert.deepEqual((await read(db)).map(x=>x.evidence_state),['on_hold','on_hold','canceled','shipping_review']);
    assert.equal((await record(second,e2)).rows.length,0);
    assert.equal((await loadOrder(2)).pickup_at,null);
    await db.exec('set role service_role');
    assert.equal((await read(db)).length,4);
    await assert.rejects(db.query('select * from public.claim_ordinary_buy_now_transfer($1)',[order(1)]),
      /permission denied/i);
    await assert.rejects(db.exec("update public.ordinary_order_release_evidence set release_authorized=true"),/permission denied|cannot update/i);
    for(const role of ['anon','authenticated']){
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(read(db),/permission denied/i);
    }
  }finally{await db.close();}
});
