import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migration=await readFile(new URL('../supabase/migrations/20261212150000_ordinary_buy_now.sql',import.meta.url),'utf8');
const seller='10000000-0000-4000-8000-000000000001';
const buyer='20000000-0000-4000-8000-000000000001';
const secondBuyer='20000000-0000-4000-8000-000000000002';
const listing='30000000-0000-4000-8000-000000000001';
const official='30000000-0000-4000-8000-000000000002';
const auction='30000000-0000-4000-8000-000000000003';

async function fixture(){
  const db=new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.marketplace_profiles (id uuid primary key);
      create table public.sneaker_listings(
        id uuid primary key,seller_id uuid not null references public.marketplace_profiles(id),
        brand text not null default 'Fixture',model_name text not null default 'Test',
        price_cents integer not null default 10000,status text not null default 'active',
        is_official boolean not null default false,is_dropship boolean not null default false,
        listing_type text not null default 'buy_now',listing_group_id uuid,storefront_duration_seconds integer,
        product_category text not null default 'sneakers',stream_id uuid,ends_at timestamptz,high_bidder_id uuid,
        buy_now_cents integer,live_auto_payment boolean not null default false,moderated_at timestamptz
      );
      create table public.orders(id uuid primary key default gen_random_uuid(),listing_id uuid);
      create table public.test_trade_restricted(id uuid primary key);
      create function public.marketplace_user_trade_restricted(p_user uuid) returns boolean
      language sql stable as $$select exists(select 1 from public.test_trade_restricted where id=p_user)$$;
      create function public.marketplace_listing_allows_new_trade(p_listing uuid,p_buyer uuid) returns boolean
      language sql stable as $$select exists(select 1 from public.sneaker_listings where id=p_listing and moderated_at is null)$$;
      grant select,insert,update,delete on public.sneaker_listings,public.orders to service_role,authenticated;
      grant select on public.marketplace_profiles,public.test_trade_restricted to service_role;
      insert into public.marketplace_profiles values ('${seller}'),('${buyer}'),('${secondBuyer}');
    `);
    await db.exec(migration);
    await db.exec('set role service_role');
    await db.query(`insert into public.ordinary_buy_now_sellers
      (user_id,stripe_account_id,terms_version,livemode,ready) values($1,'acct_fixture','test-terms',false,true)`,[seller]);
    await db.query(`insert into public.sneaker_listings(id,seller_id,ordinary_buy_now,listing_type,is_official)
      values($1,$4,true,'buy_now',false),($2,$4,false,'buy_now',true),($3,$4,false,'live_auction',false)`,
    [listing,official,auction,seller]);
    return db;
  }catch(error){await db.close();throw error;}
}
const row=async(db,sql,values=[]) => (await db.query(sql,values)).rows[0];
const reserve=(db,who=buyer,item=listing,live=false)=>row(db,'select * from public.reserve_ordinary_buy_now($1,$2,$3)',[item,who,live]);
const bind=(db,order,session='cs_test_fixture')=>db.query(`update public.ordinary_buy_now_orders
  set session_started_at=coalesce(session_started_at,clock_timestamp()),session_id=$2 where id=$1`,[order.id,session]);
const settle=(db,order,session='cs_test_fixture')=>row(db,`select * from public.settle_ordinary_buy_now($1,$2,'pi_fixture','ch_fixture','{"country":"US"}')`,[order.id,session]);
const voidOrder=(db,order,session='cs_test_fixture')=>row(db,'select * from public.void_ordinary_buy_now($1,$2)',[order.id,session]);
const claim=(db,order)=>row(db,'select * from public.claim_ordinary_buy_now_transfer($1)',[order.id]);

test('stock stays held and sale is atomic; existing listing lanes are not reserved here',async()=>{
  const db=await fixture();
  try{
    await assert.rejects(reserve(db,seller),/unavailable/);
    await assert.rejects(reserve(db,buyer,official),/unavailable/);
    await assert.rejects(reserve(db,buyer,auction),/unavailable/);
    await assert.rejects(reserve(db,buyer,listing,true),/not ready/);
    const [first,...competitors]=await Promise.allSettled([reserve(db),reserve(db,secondBuyer),reserve(db)]);
    assert.equal(first.status,'fulfilled');
    assert.equal(competitors[0].status,'rejected');
    assert.equal(competitors[1].value.id,first.value.id);
    assert.equal(first.value.total_cents,10000);
    await assert.rejects(db.query('update public.sneaker_listings set price_cents=50000 where id=$1',[listing]),/checkout in progress/);
    await assert.rejects(db.query('delete from public.sneaker_listings where id=$1',[listing]),/checkout in progress/);
    await assert.rejects(db.query('insert into public.orders(listing_id) values($1)',[listing]),/Use ordinary Buy Now/);
    await db.query('insert into public.orders(listing_id) values($1),($2)',[official,auction]);
    await bind(db,first.value);
    await assert.rejects(settle(db,first.value,'cs_test_other'),/matching ordinary/);
    const paid=await settle(db,first.value);
    assert.equal(paid.state,'paid');
    assert.deepEqual(paid.shipping,{country:'US'});
    assert.equal((await row(db,'select status from public.sneaker_listings where id=$1',[listing])).status,'sold');
    assert.equal((await settle(db,first.value)).id,paid.id);
    assert.equal((await voidOrder(db,first.value)).state,'paid');
    await assert.rejects(reserve(db,secondBuyer),/unavailable/);
    assert.equal((await claim(db,paid)).id,null);
    await db.query(`update public.ordinary_buy_now_orders
      set tracking_number='Track123',carrier_code=1,tracking_tag='skord_0123456789abcdefghijklmnopqrstuvwxyz',
          registered_at=clock_timestamp(),pickup_at=clock_timestamp() where id=$1`,[paid.id]);
    await assert.rejects(db.query("update public.ordinary_buy_now_orders set tracking_number='Other' where id=$1",[paid.id]),/binding cannot be changed/);
    await assert.rejects(db.query("update public.ordinary_buy_now_orders set session_id='cs_test_new' where id=$1",[paid.id]),/binding cannot be changed/);
    assert.equal((await claim(db,paid)).id,paid.id);
    assert.equal((await claim(db,paid)).id,null);
    await assert.rejects(db.query("update public.ordinary_buy_now_orders set transfer_started_at=null where id=$1",[paid.id]),/binding cannot be changed/);
  }finally{await db.close();}
});

test('only verified session expiry frees bound stock; uncertain request never times out locally',async()=>{
  const db=await fixture();
  try{
    const awaiting=await reserve(db);
    await db.query(`update public.ordinary_buy_now_orders set expires_at=clock_timestamp()-interval '1 second' where id=$1`,[awaiting.id]);
    const replacement=await reserve(db,secondBuyer);
    assert.notEqual(awaiting.id,replacement.id);
    await db.query(`update public.ordinary_buy_now_orders set expires_at=clock_timestamp()-interval '1 second',
      session_started_at=clock_timestamp() where id=$1`,[replacement.id]);
    await assert.rejects(reserve(db,buyer),/checkout in progress/);
    await bind(db,replacement);
    await assert.rejects(voidOrder(db,replacement,'cs_test_other'),/matching ordinary/);
    assert.equal((await voidOrder(db,replacement)).state,'void');
    assert.equal((await reserve(db)).buyer_id,buyer);
  }finally{await db.close();}
});

test('restricted or moderated orders reconcile as paid holds while clients cannot use the lane directly',async()=>{
  const db=await fixture();
  try{
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query('select * from public.ordinary_buy_now_orders'),/permission denied/);
    await assert.rejects(reserve(db),/permission denied/);
    await assert.rejects(db.query('update public.sneaker_listings set ordinary_buy_now=false where id=$1',[listing]),/cannot change its purchase lane/);
    await assert.rejects(db.query('insert into public.sneaker_listings(id,seller_id,ordinary_buy_now) values(gen_random_uuid(),$1,true)',[seller]),/server-only/);
    await db.exec('reset role');
    await db.query('insert into public.test_trade_restricted values($1)',[buyer]);
    await db.exec('set role service_role');
    await assert.rejects(reserve(db),/unavailable/);
    const pending=await reserve(db,secondBuyer);
    await bind(db,pending);
    await db.query('update public.sneaker_listings set moderated_at=clock_timestamp() where id=$1',[listing]);
    const payment=await settle(db,pending);
    assert.equal(payment.state,'blocked');
    assert.equal(payment.hold_reason,'listing-restricted-after-checkout');
    assert.ok(payment.paid_at);
    assert.equal((await claim(db,payment)).id,null);
  }finally{await db.close();}
});

test('seller tracking stays unverified on the private paid order record',async()=>{
  const db=await fixture();
  try{
    await db.exec('reset role');
    await db.exec(await readFile(new URL('../supabase/migrations/20261212172931_ordinary_buy_now_seller_tracking.sql',import.meta.url),'utf8'));
    await db.exec('set role service_role');
    const order=await reserve(db);
    const submit=`update public.ordinary_buy_now_orders set seller_tracking_number='1Z487ABC',
      seller_tracking_carrier='UPS',seller_tracking_submitted_at=clock_timestamp() where id=$1`;
    await assert.rejects(db.query(submit,[order.id]),/ordinary_seller_tracking_shape/);
    await bind(db,order);
    await settle(db,order);
    await db.query(submit,[order.id]);
    const recorded=await row(db,`select seller_tracking_number,tracking_number,tracking_tag,pickup_at
      from public.ordinary_buy_now_orders where id=$1`,[order.id]);
    assert.deepEqual(recorded,{seller_tracking_number:'1Z487ABC',tracking_number:null,tracking_tag:null,pickup_at:null});
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select seller_tracking_number from public.ordinary_buy_now_orders'),/permission denied/);
  }finally{await db.close();}
});

test('live beta destination must be allowed and immutable before beginning checkout',async()=>{
  const db=await fixture();
  try{
    await db.exec('reset role');
    await db.exec(await readFile(new URL('../supabase/migrations/20261212173455_ordinary_beta_ship_to.sql',import.meta.url),'utf8'));
    await db.exec('set role service_role');
    await db.exec("update public.ordinary_buy_now_sellers set livemode=true");
    const order=await reserve(db,buyer,listing,true);
    const shipTo={name:'Sandbox buyer',address:{line1:'123 Fixture Way',city:'Detroit',state:'MI',country:'US',postal_code:'48201'}};
    const set=`update public.ordinary_buy_now_orders set session_started_at=clock_timestamp(),beta_ship_to=$2 where id=$1`;
    await assert.rejects(db.query(set,[order.id,null]),/requires a beta shipping address/);
    await assert.rejects(db.query(set,[order.id,{...shipTo,address:{...shipTo.address,state:'NY'}}]),/ordinary_beta_ship_to_check/);
    await assert.rejects(db.query(set,[order.id,{...shipTo,address:{...shipTo.address,postal_code:'06390'}}]),/ordinary_beta_ship_to_check/);
    await db.query(set,[order.id,shipTo]);
    await assert.rejects(db.query('update public.ordinary_buy_now_orders set beta_ship_to=null where id=$1',[order.id]),
      /checkout destination cannot be changed/);
    await bind(db,order,'cs_live_fixture');
    const settleSql=`select * from public.settle_ordinary_buy_now($1,'cs_live_fixture','pi_fixture','ch_fixture',$2)`;
    await assert.rejects(db.query(settleSql,[order.id,{...shipTo,address:{...shipTo.address,line1:'987 Other Street'}}]),
      /must match the pinned destination/);
    await db.query(settleSql,[order.id,shipTo]);
    assert.deepEqual((await row(db,'select shipping from public.ordinary_buy_now_orders where id=$1',[order.id])).shipping,shipTo);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select beta_ship_to from public.ordinary_buy_now_orders'),/permission denied/);
  }finally{await db.close();}
});

test('carrier replay cannot override the pinned pickup; a later refund hold prevents a new transfer claim',async()=>{
  const db=await fixture();
  try{
    const order=await reserve(db);
    await bind(db,order);
    await settle(db,order);
    await db.query(`update public.ordinary_buy_now_orders
      set tracking_number='Track123',carrier_code=1,tracking_tag='skord_0123456789abcdefghijklmnopqrstuvwxyz',
          registered_at=paid_at where id=$1`,[order.id]);
    assert.equal((await claim(db,order)).id,null);
    await db.query('update public.ordinary_buy_now_orders set pickup_at=clock_timestamp() where id=$1',[order.id]);
    await assert.rejects(db.query("update public.ordinary_buy_now_orders set pickup_at=pickup_at+interval '1 second' where id=$1",
      [order.id]),/binding cannot be changed/);
    await db.query("update public.ordinary_buy_now_orders set hold_reason='refund-review' where id=$1",[order.id]);
    assert.equal((await claim(db,order)).id,null);
    assert.equal((await row(db,'select transfer_started_at from public.ordinary_buy_now_orders where id=$1',[order.id])).transfer_started_at,null);
  }finally{await db.close();}
});
