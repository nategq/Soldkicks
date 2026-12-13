import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import Stripe from 'stripe';

const sql = (path) => readFile(new URL('../supabase/' + path, import.meta.url), 'utf8');
const schema = 'soldkicks_ordinary_beta_review';
const hooks=registerHooks({resolve(s,c,n){
  if(/ordinary-buy-now-(delivery|refund)-reconciliation\.ts$/.test(c.parentURL??'')&&s.startsWith('./'))
    return n(s+'.ts',c);
  return n(s,c);
}});
let reconcileOrdinarySandboxDelivery,reconcileOrdinarySandboxFullRefund;
try {
  ({reconcileOrdinarySandboxDelivery}=await import('../src/lib/ordinary-buy-now-delivery-reconciliation.ts'));
  ({reconcileOrdinarySandboxFullRefund}=await import('../src/lib/ordinary-buy-now-refund-reconciliation.ts'));
}
finally { hooks.deregister(); }
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('dormant Buy Now beta caps protect the existing reservation transaction', async () => {
  const db = new PGlite();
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

    const buyer = id(8), otherBuyer = id(9);
    for (const n of [1, 2, 3, 4, 7, 8, 9]) {
      await db.query('insert into public.marketplace_profiles values ($1)', [id(n)]);
    }
    for (const n of [1, 2, 3, 4, 7]) {
      await db.query("insert into public.ordinary_buy_now_sellers (user_id,stripe_account_id,terms_version,livemode,ready) values($1,$2,'fixture',false,true)", [id(n), 'acct_fixture' + n]);
    }
    await db.exec('grant select,insert,update,delete on public.sneaker_listings to service_role; grant select on public.marketplace_profiles to service_role; set role service_role');
    const listing = async (n, seller, price, type = 'buy_now', official = false, ordinary = true) => {
      await db.query('insert into public.sneaker_listings(id,seller_id,price_cents,listing_type,is_official,ordinary_buy_now) values($1,$2,$3,$4,$5,$6)',
        [id(n), id(seller), price, type, official, ordinary]);
    };
    const reserve = async (n, who = buyer, live = false) => (await db.query(
      'select * from public.reserve_ordinary_buy_now($1,$2,$3)', [id(n), who, live])).rows[0];

    await listing(11, 1, 25000);
    await listing(12, 1, 25000);
    await listing(13, 2, 25000);
    await listing(14, 3, 25000);
    await listing(15, 4, 25000);
    await listing(16, 1, 25001);
    await listing(17, 7, 50100);
    await listing(18, 4, 25000, 'buy_now', true, false);
    await listing(19, 4, 25000, 'live_auction', false, false);
    await listing(20, 2, 25000);
    await listing(21,7,50200);
    await listing(22,7,50300);
    await db.exec('reset role');
    const historical = await reserve(17);
    const preMountSmall = await reserve(20);

    await db.exec(await sql('release-candidates/soldkicks-ordinary-buy-now-beta-caps.sql'));
    await db.exec(await sql('release-candidates/soldkicks-ordinary-buy-now-beta-reservation-scope.sql'));
    const cappedReserve=async(n,who=buyer)=>(await db.query(
      'select * from public.reserve_ordinary_buy_now_cap_rehearsal($1,$2)',[id(n),who])).rows[0];
    await assert.rejects(cappedReserve(11), /beta checkout is unavailable/);
    const absent=await db.query('select count(*)::int as n from public.ordinary_buy_now_orders where listing_id=$1',[id(11)]);
    assert.equal(absent.rows[0].n,0);
    // In-memory attachment only. The candidate contains no CREATE TRIGGER.
    await db.exec('create trigger ordinary_buy_now_beta_rehearsal_guard before insert on public.ordinary_buy_now_orders ' +
      'for each row execute function ' + schema + '.guard_new_hold()');
    const postMountHistorical=await reserve(21,otherBuyer);
    assert.equal(postMountHistorical.total_cents,50200);
    await assert.rejects(cappedReserve(11), /beta checkout is unavailable/);
    await db.exec('update ' + schema + '.controls set intake_open = true');
    for (const seller of [1, 2, 3]) {
      await db.query('insert into ' + schema + '.invites values (false,$1,$2,true)', [id(seller), 'acct_fixture' + seller]);
    }
    await assert.rejects(cappedReserve(15), /beta checkout is unavailable/);
    await assert.rejects(cappedReserve(16), /beta checkout is unavailable/);
    await assert.rejects(reserve(18), /listing is unavailable/);
    await assert.rejects(reserve(19), /listing is unavailable/);
    await db.query('insert into public.orders(listing_id) values($1),($2)', [id(18), id(19)]);
    const attested=async(orderId)=>(await db.query(
      'select public.ordinary_buy_now_cap_rehearsal_order_attested($1) as yes',[orderId])).rows[0].yes;
    assert.equal(await attested(historical.id),false);
    assert.equal(await attested(postMountHistorical.id),false);
    assert.equal(await attested(preMountSmall.id),false);
    await assert.rejects(cappedReserve(20),/beta checkout is unavailable/);
    await assert.rejects(cappedReserve(13),/beta checkout is unavailable/);
    assert.equal(await attested(preMountSmall.id),false);
    await db.query("update public.ordinary_buy_now_orders set state='void' where id=$1",[preMountSmall.id]);

    await db.query('update ' + schema + '.invites set destination=$1 where seller_id=$2', ['acct_wrong', id(1)]);
    await assert.rejects(cappedReserve(11), /beta checkout is unavailable/);
    await db.query('update ' + schema + '.invites set destination=$1 where seller_id=$2', ['acct_fixture1', id(1)]);
    await db.query('insert into ' + schema + '.invites values (false,$1,$2,true)', [id(4), 'acct_fixture4']);
    await assert.rejects(cappedReserve(11), /beta checkout is unavailable/);
    await db.query('update ' + schema + '.invites set enabled=false where seller_id=$1', [id(4)]);

    // Config may tighten within the approved ceilings; do not permit an increase.
    await assert.rejects(db.exec('update ' + schema + '.controls set max_order_cents = 25001'), {code:'23514'});
    await db.exec('update ' + schema + '.controls set max_order_cents = 24999');
    await assert.rejects(cappedReserve(11), /beta checkout is unavailable/);
    await db.exec('update ' + schema + '.controls set max_order_cents = 25000');

    const [first, competing] = await Promise.allSettled([cappedReserve(11), cappedReserve(12, otherBuyer)]);
    assert.equal(first.status, 'fulfilled');
    assert.equal(competing.status, 'rejected');
    assert.match(competing.reason.message, /beta checkout is unavailable/);
    assert.equal((await reserve(11)).id, first.value.id);
    const canUse = async (who = buyer, orderId = first.value.id) => (await db.query(
      'select public.ordinary_buy_now_cap_rehearsal_authorized($1,$2) as ready',[orderId,who])).rows[0].ready;
    assert.equal(await canUse(),true);
    assert.equal(await attested(first.value.id),true);
    assert.equal(await canUse(otherBuyer),false);
    await db.exec('alter table public.ordinary_buy_now_orders disable trigger ordinary_buy_now_beta_rehearsal_guard');
    assert.equal(await canUse(),false);
    await db.exec('alter table public.ordinary_buy_now_orders enable trigger ordinary_buy_now_beta_rehearsal_guard');
    assert.equal(await canUse(),true);
    const second=await cappedReserve(13);
    assert.equal(second.total_cents, 25000);
    await db.exec('update '+schema+'.controls set max_platform_open_cents=50000');
    await assert.rejects(cappedReserve(14),/beta checkout is unavailable/);
    await db.exec('update '+schema+'.controls set max_platform_open_cents=75000');
    const third=await cappedReserve(14);
    assert.equal(third.total_cents, 25000);
    const total = await db.query("select sum(total_cents)::int as cents from public.ordinary_buy_now_orders where not livemode and state <> 'void' and public.ordinary_buy_now_cap_rehearsal_order_attested(id)");
    assert.equal(total.rows[0].cents, 75000);

    // A reserved order may settle, but capacity stays held until a complete
    // provider refund is reconciled; partial, unrelated, or disputed refunds are denied.
    await db.query(`update public.ordinary_buy_now_orders set state='paid',
      session_started_at=clock_timestamp(),session_id='cs_test_fixturefullrefund',
      paid_at=clock_timestamp(),intent_id='pi_fixturefullrefund',charge_id='ch_fixturefullrefund',
      hold_reason='refund-review' where id=$1`, [first.value.id]);
    const record=async (amount,account='acct_fixture1',disputed=false)=>(await db.query(
      'select '+schema+'.record_full_refund($1,$2,$3,$4,$5,$6) as recorded',
      [first.value.id,account,'ch_fixturefullrefund',amount,'evt_fixturefullrefund',disputed])).rows[0].recorded;
    const counts=async()=>(await db.query('select '+schema+
      '.counts_against_capacity(id,state,hold_reason,charge_id) as counts from public.ordinary_buy_now_orders where id=$1',
      [first.value.id])).rows[0].counts;
    assert.equal(await counts(),true);
    assert.equal(await record(24999),false);
    assert.equal(await record(25000,'acct_wrong'),false);
    assert.equal(await record(25000,'acct_fixture1',true),false);
    assert.equal(await counts(),true);
    const refundEnv={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-buyer-order-status-review',
      NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',ORDINARY_BUY_NOW_ENABLED:'sandbox',
      ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL:'1'};
    const refundOrder={id:first.value.id,accountId:'acct_fixture1',chargeId:'ch_fixturefullrefund',
      intentId:'pi_fixturefullrefund',totalCents:25000,livemode:false,state:'paid',holdReason:'refund-review'};
    const localStripe=new Stripe('sk_test_local_fixture');
    const payload=JSON.stringify({id:'evt_fixturefullrefund',type:'charge.refunded',livemode:false,account:refundOrder.accountId,
      data:{object:{id:refundOrder.chargeId}}});
    const secret='whsec_local_fixture_not_a_secret';
    const sig=localStripe.webhooks.generateTestHeaderString({payload,secret});
    const signedEvent=localStripe.webhooks.constructEvent(payload,sig,secret);
    const reader={charges:{retrieve:async(id,params,options)=>{
      assert.equal(id,refundOrder.chargeId);
      assert.equal(options.stripeAccount,refundOrder.accountId);
      return {id,payment_intent:refundOrder.intentId,livemode:false,currency:'usd',amount:25000,
        amount_captured:25000,amount_refunded:25000,refunded:true,disputed:false,paid:true,captured:true,status:'succeeded'};
    }},refunds:{list:async(params,options)=>{
      assert.equal(params.charge,refundOrder.chargeId);
      assert.equal(options.stripeAccount,refundOrder.accountId);
      return {has_more:false,data:[{id:'re_localFixture',charge:refundOrder.chargeId,payment_intent:refundOrder.intentId,
        amount:25000,status:'succeeded',currency:'usd'}]};
    }}};
    const recordRefundProof=async(proof)=>(await db.query('select '+schema+
      '.record_full_refund($1,$2,$3,$4,$5,$6) as recorded',
      [proof.orderId,proof.accountId,proof.chargeId,proof.totalCents,proof.eventId,proof.disputed])).rows[0].recorded;
    const reconcileRefund=()=>reconcileOrdinarySandboxFullRefund(refundEnv,signedEvent,refundOrder,reader,recordRefundProof);
    assert.equal(await reconcileRefund(),'recorded');
    assert.equal(await reconcileRefund(),'recorded');
    assert.equal((await db.query('select count(*)::int as n from '+schema+'.full_refund_dispositions')).rows[0].n,1);
    assert.equal(await counts(),false);
    const replacement=await cappedReserve(12,otherBuyer);
    assert.equal(replacement.seller_id,id(1));
    await db.query("update public.ordinary_buy_now_orders set state='void' where id=$1 and session_started_at is null and session_id is null",[replacement.id]);
    await db.query("update public.ordinary_buy_now_orders set hold_reason='dispute-review' where id=$1",[first.value.id]);
    assert.equal(await counts(),true);
    assert.equal(await reconcileRefund(),'review_required');
    assert.equal(await record(25000),false);
    await assert.rejects(cappedReserve(12,otherBuyer),/beta checkout is unavailable/);

    await db.exec('update ' + schema + '.controls set intake_open = false');
    assert.equal(await canUse(buyer,second.id),false);
    assert.equal(await attested(second.id),true);
    await assert.rejects(cappedReserve(13),/beta checkout is unavailable/);
    // An existing RPC replay deliberately does not INSERT. A future route must
    // check intake before giving back a Checkout URL, even for this same buyer.
    assert.equal((await reserve(13)).id, second.id);
    await assert.rejects(reserve(21,otherBuyer,true), /seller is not ready to accept payment/);
    for (const role of ['anon','authenticated','service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select * from ' + schema + '.invites'), {code: '42501'});
      await assert.rejects(attested(second.id),{code:'42501'});
      await assert.rejects(db.query('select public.ordinary_buy_now_cap_rehearsal_authorized($1,$2)',[first.value.id,buyer]),{code:'42501'});
      await db.exec('reset role');
    }

    // Model the smallest later Sandbox mount for the application backend.
    // This SQL runs only in the disposable in-memory fixture, never migrations.
    await db.exec(`
      grant usage on schema ${schema} to service_role;
      grant select on ${schema}.controls,${schema}.invites,
        ${schema}.full_refund_dispositions,${schema}.delivery_dispositions to service_role;
      grant execute on function ${schema}.counts_against_capacity(uuid,text,text,text),
        public.reserve_ordinary_buy_now_cap_rehearsal(uuid,uuid),
        public.ordinary_buy_now_cap_rehearsal_authorized(uuid,uuid),
        public.ordinary_buy_now_cap_rehearsal_order_attested(uuid) to service_role;
      update ${schema}.controls set intake_open=true;
    `);
    await db.query("update public.ordinary_buy_now_orders set expires_at=clock_timestamp()-interval '1 second' where id=$1 and session_started_at is null and session_id is null",[third.id]);
    await db.exec('set role service_role');
    assert.equal(await canUse(buyer,second.id),true);
    assert.equal(await attested(second.id),true);
    await assert.rejects(db.exec('select * from '+schema+'.admitted_holds'),{code:'42501'});
    await assert.rejects(db.exec('delete from '+schema+'.admitted_holds'),{code:'42501'});
    await assert.rejects(db.exec('select '+schema+'.guard_new_hold()'),{code:'42501'});
    assert.equal(await canUse(otherBuyer,second.id),false);
    await assert.rejects(db.exec('select * from '+schema+'.reservation_context'),{code:'42501'});
    await db.exec('begin');
    assert.equal((await cappedReserve(13)).id,second.id);
    const sameTxLegacy=await reserve(22,otherBuyer);
    await db.exec('commit');
    assert.equal(await attested(sameTxLegacy.id),false);
    const fresh=await cappedReserve(14,otherBuyer);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from '+schema+'.reservation_context')).rows[0].n,0);
    await db.exec('set role service_role');
    assert.notEqual(fresh.id,third.id);
    assert.equal(fresh.buyer_id,otherBuyer);
    assert.equal(await canUse(otherBuyer,fresh.id),true);
    await assert.rejects(db.exec('update '+schema+'.controls set intake_open=false'),{code:'42501'});
    await assert.rejects(db.exec('update '+schema+'.controls set max_order_cents=24999'),{code:'42501'});
    await assert.rejects(db.exec('update '+schema+'.invites set enabled=false'),{code:'42501'});
    await assert.rejects(record(25000),{code:'42501'});
    await db.exec('reset role');
    // Delivery evidence can resolve an order, but cannot be claimed by the
    // checkout role and is never released by pickup or tracking alone.
    const tag='skord_'+'k'.repeat(32), ref='b'.repeat(64);
    const recordedAt=Date.now(), delivery=new Date(recordedAt-1_000).toISOString();
    await db.query(`update public.ordinary_buy_now_orders set state='paid',
      session_started_at=clock_timestamp(),session_id='cs_test_deliveryFixture',
      paid_at=$2,intent_id='pi_deliveryFixture',charge_id='ch_deliveryFixture',
      tracking_number='FixtureTracking',tracking_tag=$3,carrier_code=3011,registered_at=$4,pickup_at=$5 where id=$1`,
      [fresh.id,new Date(recordedAt-8000).toISOString(),tag,new Date(recordedAt-6000).toISOString(),new Date(recordedAt-4000).toISOString()]);
    const delivered=async (carrier=3011,stamp=delivery,key=ref)=>(await db.query('select '+schema+
      '.record_verified_delivery($1,$2,$3,$4,$5,$6) as ok',[fresh.id,'ch_deliveryFixture',tag,carrier,stamp,key])).rows[0].ok;
    const current=async()=>(await db.query('select '+schema+
      '.counts_against_capacity(id,state,hold_reason,charge_id) as counts from public.ordinary_buy_now_orders where id=$1',
      [fresh.id])).rows[0].counts;
    assert.equal(await current(),true);
    assert.equal(await delivered(12),false);
    assert.equal(await delivered(3011,new Date(recordedAt-5000).toISOString()),false);
    await db.exec('set role service_role');
    await assert.rejects(delivered(),{code:'42501'});
    await db.exec('reset role');
    const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-buyer-order-status-review',
      NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',ORDINARY_BUY_NOW_ENABLED:'sandbox',
      ORDINARY_BUY_NOW_BETA_CAPS_REHEARSAL:'1'};
    const order={id:fresh.id,livemode:false,state:'paid',holdReason:null,chargeId:'ch_deliveryFixture',
      tag,carrierCode:3011,trackingNumber:'FixtureTracking',registeredAt:recordedAt-6000,pickupAt:recordedAt-4000};
    const event={stage:'Delivered',sub_status:'Delivered_Other',time_utc:delivery};
    const raw=Buffer.from(JSON.stringify({event:'TRACKING_UPDATED',data:{tag,carrier:3011,number:'FixtureTracking',
      track_info:{latest_status:{status:'Delivered',sub_status:'Delivered_Other'},latest_event:event,
        tracking:{providers:[{provider:{key:3011},events:[event]}]}}}}));
    const key='only_a_local_fixture';
    const signature=createHash('sha256').update(raw).update('/').update(key).digest('hex');
    let attemptedWrites=0;
    const recordProof=async(proof)=>{
      attemptedWrites++;
      return (await db.query('select '+schema+'.record_verified_delivery($1,$2,$3,$4,$5,$6) as ok',
        [proof.orderId,proof.chargeId,proof.tag,proof.carrierCode,proof.deliveredAt,proof.reference])).rows[0].ok;
    };
    const reconcile=(scope=env,source={raw,key,signature,order})=>
      reconcileOrdinarySandboxDelivery(scope,source,recordProof,recordedAt);
    assert.equal(await reconcile({...env,VERCEL_ENV:'production'}),'not_applicable');
    assert.equal(await reconcile(env,{raw,key,signature,order:{...order,livemode:true}}),'not_applicable');
    assert.equal(await reconcile(env,{raw,key,signature:'0'.repeat(64),order}),'unverified');
    assert.equal(attemptedWrites,0);
    assert.equal(await reconcile(),'recorded');
    assert.equal(await reconcile(),'recorded');
    assert.equal((await db.query('select count(*)::int as n from '+schema+'.delivery_dispositions')).rows[0].n,1);
    assert.equal(await delivered(3011,delivery,'c'.repeat(64)),false);
    assert.equal(await current(),false);
    await db.query("update public.ordinary_buy_now_orders set hold_reason='dispute-review' where id=$1",[fresh.id]);
    assert.equal(await current(),true);
    // Stale app data still cannot approve a write after the DB hold changes.
    assert.equal(await reconcile(),'review_required');
    for(const role of ['anon','authenticated']){
      await db.exec('set role '+role);
      await assert.rejects(cappedReserve(13),{code:'42501'});
      await assert.rejects(canUse(buyer,second.id),{code:'42501'});
      await db.exec('reset role');
    }
  } finally {
    await db.close();
  }
});
