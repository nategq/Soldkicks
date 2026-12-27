import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

// Executes the Phase 11 release candidate against a minimal fixture schema
// (stub dependencies only). This validates the candidate SQL logic locally;
// it is not hosted/production evidence and applies nothing anywhere real.
const rc=await readFile(new URL(
  '../supabase/release-candidates/ordinary-live-autopay-setup-only.sql',import.meta.url),'utf8');

const seller='10000000-0000-4000-8000-000000000001';
const buyer1='20000000-0000-4000-8000-000000000001';
const buyer2='20000000-0000-4000-8000-000000000002';
const room='30000000-0000-4000-8000-000000000001';
const item='40000000-0000-4000-8000-000000000001';
const item2='40000000-0000-4000-8000-000000000002';
const consent1='50000000-0000-4000-8000-000000000001';
const consent2='50000000-0000-4000-8000-000000000002';
const req=n=>'60000000-0000-4000-8000-00000000000'+n;
const shipping=JSON.stringify({name:'Buyer Fixture',address:{line1:'1 Main',city:'Albany',state:'NY',postal_code:'12207',country:'US'}});

async function fixture(preSeed=''){
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.marketplace_profiles(id uuid primary key,
        seller_verified boolean not null default false,stripe_account_id text,
        stripe_customer_id text,has_payment_method boolean not null default false);
      create table public.live_streams(id uuid primary key,seller_id uuid,
        status text not null default 'live',pinned_listing_id uuid,auction_promo text);
      create table public.sneaker_listings(id uuid primary key,seller_id uuid,
        brand text default 'Jordan',model_name text default 'Fixture',us_size numeric default 9,
        size_system text default 'US',photo_urls text[] default array['/fixture.webp'],
        listing_type text not null default 'live_auction',price_cents integer not null default 5000,
        buy_now_cents integer,status text not null default 'queued',stream_id uuid,
        ends_at timestamptz,high_bidder_id uuid,high_bid_cents integer,
        live_auto_payment boolean not null default false,live_round_started_at timestamptz,
        is_official boolean not null default false,live_moderated_at timestamptz,
        moderated_at timestamptz,storefront_starts_at timestamptz);
      create table public.bids(id bigint generated always as identity primary key,
        listing_id uuid,bidder_id uuid,amount_cents integer,
        created_at timestamptz not null default clock_timestamp());
      create table public.orders(id uuid primary key default gen_random_uuid(),
        listing_id uuid,buyer_id uuid,seller_id uuid,amount_cents integer,fee_cents integer,
        stripe_account_id text,stripe_session_id text,stripe_payment_intent_id text unique,
        status text not null default 'pending',is_official boolean not null default false,
        payment_livemode boolean,checkout_expires_at timestamptz,shipping jsonb,
        buyer_email text,checkout_buyer_name text,sneaker_title text,sneaker_size numeric,
        sneaker_size_system text,sneaker_photo text,live_payment_relisted_at timestamptz,
        created_at timestamptz not null default clock_timestamp());
      create table public.live_bid_consents(buyer_id uuid,livemode boolean,consent_id uuid,
        customer_id text,setup_session_id text,shipping jsonb,primary key(buyer_id,livemode));
      create table public.live_bid_payment_snapshots(bid_id bigint primary key,buyer_id uuid,
        livemode boolean,consent_id uuid,customer_id text,payment_method_id text,shipping jsonb);
      create table public.live_auction_payments(order_id uuid primary key,bid_id bigint unique,
        state text not null default 'processing'
          check(state in ('processing','paid','declined','needs_action','restarted')),
        lease_until timestamptz not null default clock_timestamp(),
        updated_at timestamptz not null default clock_timestamp());
      create table public.live_bid_holds(id uuid primary key,listing_id uuid,buyer_id uuid,
        livemode boolean,round_started_at timestamptz,amount_cents integer,fee_cents integer,
        destination text,stripe_intent_id text unique,bid_id bigint,
        expires_at timestamptz not null default clock_timestamp()+interval '25 seconds',
        released_at timestamptz);
      create function public.marketplace_independent_platform_fee(p_amount integer)
        returns integer language sql immutable strict set search_path='' as
        $$select ((p_amount::bigint*700+5000)/10000)::integer$$;
      create function public.marketplace_listing_allows_new_trade(p_listing uuid,p_buyer uuid)
        returns boolean language sql stable set search_path='' as
        $$select exists(select 1 from public.sneaker_listings where id=p_listing and moderated_at is null)$$;
      create function public.start_flash_bid(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer)
        returns void language plpgsql set search_path='' as $$
        begin
          update public.sneaker_listings set status='active',stream_id=p_room,
            price_cents=p_price_cents,ends_at=clock_timestamp()+make_interval(secs=>p_seconds)
            where id=p_listing;
          update public.live_streams set pinned_listing_id=p_listing where id=p_room;
        end $$;
      create function public.start_flash_bid_with_promo(p_room uuid,p_seller uuid,p_listing uuid,p_seconds integer,p_price_cents integer,p_promo text)
        returns void language plpgsql set search_path='' as $$
        begin
          perform public.start_flash_bid(p_room,p_seller,p_listing,p_seconds,p_price_cents);
          update public.live_streams set auction_promo=p_promo where id=p_room;
        end $$;
      create function public.reserve_market_checkout(p_user uuid,p_listing uuid,p_room uuid,p_livemode boolean,p_official_enabled boolean)
        returns public.orders language plpgsql set search_path='' as $$
        declare purchase public.orders;
        begin
          purchase:=public.reserve_checkout(p_user,p_listing,p_room);
          update public.orders set payment_livemode=p_livemode where id=purchase.id returning * into purchase;
          return purchase;
        end $$;
      grant select,insert,update,delete on all tables in schema public to service_role;
      grant usage,select on all sequences in schema public to service_role;
      insert into public.marketplace_profiles(id,seller_verified,stripe_account_id) values('${seller}',true,'acct_seller');
      insert into public.marketplace_profiles(id,stripe_customer_id) values('${buyer1}','cus_buyer1'),('${buyer2}','cus_buyer2');
      insert into public.live_bid_consents values
        ('${buyer1}',false,'${consent1}','cus_buyer1','cs_test_1','${shipping}'),
        ('${buyer2}',false,'${consent2}','cus_buyer2','cs_test_2','${shipping}');
      insert into public.live_streams(id,seller_id,status) values('${room}','${seller}','live');
      insert into public.sneaker_listings(id,seller_id,price_cents,status)
        values('${item}','${seller}',5000,'queued'),('${item2}','${seller}',5000,'queued');
    `);
    if(preSeed)await db.exec(preSeed);
    await db.exec(rc);
    return db;
  }catch(error){await db.close();throw error;}
}
const row=async(db,sql,values=[]) => (await db.query(sql,values)).rows[0];
const rows=async(db,sql,values=[]) => (await db.query(sql,values)).rows;
const bid=(db,who,listing,round,amount,request,consent,customer,method)=>
  row(db,'select * from public.place_eligible_live_bid($1,$2,$3,false,$4,$5,$6,$7,$8,$9)',
    [who,room,listing,round,amount,consent,customer,method,request]);
const roundOf=async(db,listing)=>
  (await row(db,'select live_round_started_at::text as r from public.sneaker_listings where id=$1',[listing])).r;
const claim=(db,listing)=>rows(db,'select * from public.claim_live_winner_settlement($1,false)',[listing]);
async function controls(db,bidding,settlement){
  await db.exec('reset role');
  await db.query('update public.live_auction_controls set bidding_enabled=$1,settlement_enabled=$2 where id',
    [bidding,settlement]);
  await db.exec('set role service_role');
}

test('setup-only bidding, winner settlement, canceled restart, paid sale',async()=>{
  const db=await fixture();
  try{
    await db.exec('set role service_role');
    // Default-closed controls: no round, and service_role cannot flip them.
    await assert.rejects(db.query(
      'select public.start_automatic_flash_bid($1,$2,$3,30,5000,$4)',[room,seller,item,'x']),
      /temporarily paused/);
    await assert.rejects(db.query(
      'update public.live_auction_controls set bidding_enabled=true where id'),
      /permission denied/);
    await controls(db,true,true);
    await db.query('select public.start_automatic_flash_bid($1,$2,$3,30,5000,$4)',
      [room,seller,item,'Fixture']);
    const round=await roundOf(db,item);
    // Direct place_bid and legacy hold writers fail closed.
    await assert.rejects(db.query('select * from public.place_bid($1,$2,$3)',[buyer1,item,room]),
      /Save a card and shipping/);
    await assert.rejects(db.query(
      'select * from public.prepare_live_bid_hold($1,$2,$3,$4,false,$5,5000)',
      [req(9),buyer1,room,item,round]),/Bidding has changed/);
    await assert.rejects(db.query(
      'select * from public.place_authorized_live_bid($1,$2,$3,$4,false,$5,$6,$7,$8,5000)',
      [req(9),buyer1,room,item,consent1,'cus_buyer1','pm_buyer1','pi_Legacy']),
      /Bidding has changed/);
    // Free bidding: outbid buyer re-bids immediately, no holds anywhere.
    const first=await bid(db,buyer1,item,round,5000,req(1),consent1,'cus_buyer1','pm_buyer1');
    const replay=await bid(db,buyer1,item,round,5000,req(1),consent1,'cus_buyer1','pm_buyer1');
    assert.equal(replay.id,first.id);
    await assert.rejects(bid(db,buyer1,item,round,5500,req(1),consent1,'cus_buyer1','pm_buyer1'),
      /already used/);
    await assert.rejects(bid(db,buyer2,item,round,5000,req(2),consent2,'cus_buyer2','pm_buyer2'),
      /bid price changed/);
    await bid(db,buyer2,item,round,5500,req(2),consent2,'cus_buyer2','pm_buyer2');
    const high=await bid(db,buyer1,item,round,6000,req(3),consent1,'cus_buyer1','pm_buyer1');
    assert.equal(high.amount_cents,6000);
    assert.equal((await row(db,'select count(*)::int as n from public.live_bid_holds')).n,0);
    assert.equal((await row(db,'select count(*)::int as n from public.live_bid_payment_snapshots')).n,3);
    assert.equal((await claim(db,item)).length,0,'open round is not claimed');
    // Settlement claim: one order, 7% fee, destination pinned, no intent yet.
    await db.query("update public.sneaker_listings set ends_at=clock_timestamp()-interval '1 second' where id=$1",[item]);
    assert.ok((await rows(db,'select * from public.list_due_automatic_live_winners(false)'))
      .some(r=>r.listing_id===item));
    const [won]=await claim(db,item);
    assert.equal(won.claimed,true);
    assert.equal(won.amount_cents,6000);
    assert.equal(won.fee_cents,420);
    assert.equal(won.stripe_account_id,'acct_seller');
    assert.equal(won.intent_id,null);
    assert.equal(won.buyer_payment_method,'pm_buyer1');
    const [again]=await claim(db,item);
    assert.equal(again.order_id,won.order_id);
    assert.equal(again.claimed,false);
    assert.equal((await row(db,'select count(*)::int as n from public.orders where listing_id=$1',[item])).n,1);
    // Bind-once.
    assert.equal((await row(db,'select public.bind_live_winner_intent($1,$2) as ok',[won.order_id,'pi_Winner1'])).ok,true);
    assert.equal((await row(db,'select public.bind_live_winner_intent($1,$2) as ok',[won.order_id,'pi_Winner1'])).ok,true);
    await assert.rejects(db.query('select public.bind_live_winner_intent($1,$2)',[won.order_id,'pi_Other']),
      /different payment/);
    // Canceled is distinct and sticky; restart/relist preserves the listing.
    await db.query("select public.set_live_winner_payment($1,'pi_Winner1',6000,false,'canceled',null)",[won.order_id]);
    assert.equal((await row(db,'select state from public.live_auction_payments where order_id=$1',[won.order_id])).state,'canceled');
    await db.query("select public.set_live_winner_payment($1,'pi_Winner1',6000,false,'processing',null)",[won.order_id]);
    await db.query("select public.set_live_winner_payment($1,'pi_Winner1',6000,false,'declined',null)",[won.order_id]);
    assert.equal((await row(db,'select state from public.live_auction_payments where order_id=$1',[won.order_id])).state,'canceled');
    await assert.rejects(db.query('select public.restart_automatic_live_bid($1,$2,$3,false)',
      [won.order_id,buyer2,'pi_Winner1']),/can no longer be restarted/);
    assert.equal((await row(db,'select public.restart_automatic_live_bid($1,$2,$3,false) as ok',
      [won.order_id,seller,'pi_Winner1'])).ok,true);
    const relisted=await row(db,'select status,high_bidder_id,price_cents from public.sneaker_listings where id=$1',[item]);
    assert.equal(relisted.status,'active');
    assert.equal(relisted.high_bidder_id,null);
    assert.equal(relisted.price_cents,5000);
    assert.equal((await claim(db,item)).length,0,'old bid is not re-claimed');
    // Restarted round sells and pays exactly once.
    const round2=await roundOf(db,item);
    await bid(db,buyer2,item,round2,5000,req(4),consent2,'cus_buyer2','pm_buyer2');
    await db.query("update public.sneaker_listings set ends_at=clock_timestamp()-interval '1 second' where id=$1",[item]);
    const [sold]=await claim(db,item);
    assert.notEqual(sold.order_id,won.order_id);
    assert.equal(sold.fee_cents,350);
    await db.query('select public.bind_live_winner_intent($1,$2)',[sold.order_id,'pi_Winner2']);
    assert.equal((await row(db,
      "select public.set_live_winner_payment($1,'pi_Winner2',5000,false,'paid','buyer@example.test') as ok",
      [sold.order_id])).ok,true);
    assert.equal((await row(db,
      "select public.set_live_winner_payment($1,'pi_Winner2',5000,false,'paid','buyer@example.test') as ok",
      [sold.order_id])).ok,false);
    const order=await row(db,'select status,shipping from public.orders where id=$1',[sold.order_id]);
    assert.equal(order.status,'awaiting_shipment');
    assert.equal(order.shipping.name,'Buyer Fixture');
    assert.equal((await row(db,'select status from public.sneaker_listings where id=$1',[item])).status,'sold');
    await assert.rejects(db.query('select public.restart_automatic_live_bid($1,$2,$3,false)',
      [sold.order_id,seller,'pi_Winner2']),/can no longer be restarted/);
    // Privileges: app roles cannot reach the new RPCs or tables.
    await db.exec('reset role');
    for(const fn of [
      'public.place_eligible_live_bid(uuid,uuid,uuid,boolean,timestamptz,integer,uuid,text,text,uuid)',
      'public.claim_live_winner_settlement(uuid,boolean)',
      'public.bind_live_winner_intent(uuid,text)']){
      assert.equal((await row(db,
        "select has_function_privilege('authenticated',$1,'execute') as ok",[fn])).ok,false,fn);
      assert.equal((await row(db,
        "select has_function_privilege('anon',$1,'execute') as ok",[fn])).ok,false,fn);
    }
    assert.equal((await row(db,
      "select has_table_privilege('authenticated','public.live_auction_controls','select') as ok")).ok,false);
    assert.equal((await row(db,
      "select has_table_privilege('authenticated','public.live_bid_requests','select') as ok")).ok,false);
  }finally{await db.close();}
});

test('controls gate new rounds/bids/claims while settlement drains',async()=>{
  const db=await fixture();
  try{
    await db.exec('set role service_role');
    await controls(db,true,false);
    await db.query('select public.start_automatic_flash_bid($1,$2,$3,30,5000,$4)',
      [room,seller,item2,'Fixture']);
    const round=await roundOf(db,item2);
    await bid(db,buyer1,item2,round,5000,req(1),consent1,'cus_buyer1','pm_buyer1');
    await db.query("update public.sneaker_listings set ends_at=clock_timestamp()-interval '1 second' where id=$1",[item2]);
    assert.equal((await claim(db,item2)).length,0,'settlement control closed: no order created');
    assert.equal((await row(db,'select count(*)::int as n from public.orders where listing_id=$1',[item2])).n,0);
    await controls(db,false,true);
    const [won]=await claim(db,item2);
    assert.equal(won.claimed,true);
    // Bidding off: in-flight settlement still drains after lease expiry.
    await controls(db,false,false);
    await db.query("update public.live_auction_payments set lease_until=clock_timestamp()-interval '1 second' where order_id=$1",[won.order_id]);
    const [drained]=await claim(db,item2);
    assert.equal(drained.order_id,won.order_id);
    assert.equal(drained.claimed,true);
    // Declined restart returns the listing to the queue when the room ended.
    await db.query('select public.bind_live_winner_intent($1,$2)',[won.order_id,'pi_Declined']);
    await db.query("select public.set_live_winner_payment($1,'pi_Declined',5000,false,'declined',null)",[won.order_id]);
    await db.query("update public.live_streams set status='ended' where id=$1",[room]);
    assert.equal((await row(db,'select public.restart_automatic_live_bid($1,$2,$3,false) as ok',
      [won.order_id,seller,'pi_Declined'])).ok,false);
    const queued=await row(db,'select status,high_bidder_id,price_cents from public.sneaker_listings where id=$1',[item2]);
    assert.equal(queued.status,'queued');
    assert.equal(queued.high_bidder_id,null);
    assert.equal(queued.price_cents,5000);
  }finally{await db.close();}
});

test('drain guard refuses install over unresolved legacy state',async()=>{
  await assert.rejects(fixture(`
    insert into public.live_bid_holds(id,listing_id,buyer_id,livemode,round_started_at,
      amount_cents,fee_cents,destination,stripe_intent_id)
    values('${req(8)}','${item}','${buyer1}',false,clock_timestamp(),5000,350,'acct_seller','pi_LegacyHold');
  `),/unreleased legacy bid holds/);
  await assert.rejects(fixture(`
    insert into public.bids(listing_id,bidder_id,amount_cents) values('${item}','${buyer1}',5000);
    insert into public.live_bid_payment_snapshots
      select id,'${buyer1}',false,'${consent1}','cus_buyer1','pm_buyer1','${shipping}' from public.bids;
    insert into public.orders(id,listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,payment_livemode)
      values('${req(7)}','${item}','${buyer1}','${seller}',5000,350,'acct_seller',false);
    insert into public.live_auction_payments(order_id,bid_id,state)
      select '${req(7)}',id,'processing' from public.bids;
  `),/processing winner payments/);
  await assert.rejects(fixture(`
    update public.sneaker_listings set live_auto_payment=true,status='active',
      ends_at=clock_timestamp()+interval '30 seconds' where id='${item}';
  `),/automatic live round is still open/);
});
