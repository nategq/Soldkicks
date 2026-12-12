import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const load=(name)=>readFile(new URL(name,import.meta.url),'utf8');
const candidate=await load('../supabase/release-candidates/ordinary-order-release-evidence.sql');
const base=await load('../supabase/migrations/20261212150000_ordinary_buy_now.sql');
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
    await db.query(`update public.ordinary_buy_now_orders set pickup_at=now()-interval '1 day'
      where id=$1 and pickup_at is null`,[order(1)]);
    const before=await read(db);
    assert.deepEqual(before.map(x=>x.evidence_state),['pickup_recorded','awaiting_pickup','canceled','shipping_review']);
    assert.ok(before.every(x=>x.release_authorized===false));
    const retry=await db.query(`update public.ordinary_buy_now_orders set pickup_at=now()
      where id=$1 and pickup_at is null returning id`,[order(1)]);
    assert.equal(retry.rows.length,0);
    assert.deepEqual(await read(db),before);
    await db.query(`update public.ordinary_buy_now_orders set hold_reason='refund-review' where id=$1`,[order(1)]);
    await db.query(`update public.ordinary_buy_now_orders set hold_reason='dispute-review' where id=$1`,[order(2)]);
    assert.deepEqual((await read(db)).map(x=>x.evidence_state),['on_hold','on_hold','canceled','shipping_review']);
    await db.exec('set role service_role');
    assert.equal((await read(db)).length,4);
    await assert.rejects(db.exec("update public.ordinary_order_release_evidence set release_authorized=true"),/permission denied|cannot update/i);
    for(const role of ['anon','authenticated']){
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(read(db),/permission denied/i);
    }
  }finally{await db.close();}
});
