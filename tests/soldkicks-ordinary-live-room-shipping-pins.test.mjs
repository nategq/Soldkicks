import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const room=id(1), open=id(2), closed=id(3), seller=id(4), buyer=id(5), fallbackBuyer=id(6), bid=id(7), pin=id(8);
const terms='2026-12-12-direct-v1',acct='acct_fixture';
const eligible={name:'Fixture',address:{line1:'100 Fixture Way',city:'Detroit',state:'MI',postal_code:'48201',country:'US'}};
const schema='soldkicks_ordinary_auction_review';

test('private Sandbox shipping is pinned once and resolves only the exact unheld consent after close',async()=>{
  const db=new PGlite();
  const result=async(sql,...params)=>(await db.query(sql,params)).rows[0]?.value;
  try{
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create table public.ordinary_buy_now_sellers
      (user_id uuid primary key,stripe_account_id text,ready boolean,livemode boolean,terms_version text)`);
    for(const suffix of ['auction-consent-and-claims','auction-winner-attempts','live-room-shipping-pins']){
      await db.exec(await readFile(new URL('../supabase/release-candidates/soldkicks-ordinary-'+suffix+'.sql',import.meta.url),'utf8'));
    }
    await db.query('insert into public.ordinary_buy_now_sellers values($1,$2,true,false,$3)',[seller,acct,terms]);
    await db.query(`insert into ${schema}.scopes(lane,scope_id,listing_id,room_id,seller_id,seller_account,opens_at,closes_at)
      values ('ordinary_live_room',$1,$2,$3,$4,$5,now()-interval '3 minutes',now()+interval '1 hour'),
             ('ordinary_live_room',$6,$2,$3,$4,$5,now()-interval '3 minutes',now()-interval '1 minute')`,
      [open,id(9),room,seller,acct,closed]);
    const pinAddress=(scope,actor=buyer,ship=eligible,roomId=room)=>result(
      `select ${schema}.pin_live_room_shipping($1,$2,$3,$4) value`,roomId,scope,actor,JSON.stringify(ship));
    const openPin=await pinAddress(open);
    assert.ok(openPin);
    assert.equal(await pinAddress(open),openPin);
    assert.equal(await pinAddress(open,buyer,{...eligible,name:'Changed'}),null);
    assert.equal(await pinAddress(open,seller),null);
    assert.equal(await pinAddress(open,fallbackBuyer,eligible,id(10)),null);
    await assert.rejects(pinAddress(open,fallbackBuyer,{...eligible,address:{...eligible.address,postal_code:'06390'}}),/check constraint/);
    assert.equal(await pinAddress(closed),null);
    await assert.rejects(db.query(`update ${schema}.live_room_shipping_pins set ship_to=$2 where pin_id=$1`,
      [openPin,JSON.stringify(eligible)]),/append-only/);

    // Supervisor-only seeded closed scope. The public pin writer above cannot
    // make a retrospective shipping pin or choose a winner for the room.
    await db.query(`insert into ${schema}.live_room_shipping_pins(pin_id,scope_id,buyer_id,ship_to,pinned_at)
      values($1,$2,$3,$4,now()-interval '2 minutes')`,[pin,closed,buyer,JSON.stringify(eligible)]);
    assert.equal(await result(`select ${schema}.record_consent('ordinary_live_room',$1,$2,$3,9999,
      now()-interval '90 seconds',$4,$5) value`,closed,bid,buyer,terms,pin),true);
    const claim=await result(`select ${schema}.claim_winner('ordinary_live_room',$1,$2,$3,$4,$5,$6,$7,9999,
      $8,now()-interval '30 seconds',null) value`,closed,id(9),room,seller,acct,bid,buyer,pin);
    const resolve=(key=claim,roomId=room)=>result(`select ${schema}.resolve_live_room_claim_shipping($1,$2,$3) value`,roomId,closed,key);
    assert.ok(claim);
    const proof=await resolve();
    assert.equal(proof.state,'candidate_only');
    assert.equal(proof.feeCents,700);
    assert.deepEqual(proof.shipping,eligible);
    assert.equal(await resolve(id(10)),null);
    assert.equal(await resolve(claim,id(10)),null);
    await db.query('update public.ordinary_buy_now_sellers set ready=false where user_id=$1',[seller]);
    assert.equal(await resolve(),null);
    await db.query('update public.ordinary_buy_now_sellers set ready=true where user_id=$1',[seller]);
    assert.equal(await result(`select ${schema}.record_winner_hold('ordinary_live_room',$1,$2,'disputed') value`,closed,claim),true);
    assert.equal(await resolve(),null);
    await db.exec('set role service_role');
    await assert.rejects(resolve(),/permission denied/);
  }finally{await db.close();}
});
