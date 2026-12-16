import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {officialFirstSaleListing as pair} from '../src/lib/official-first-sale.mjs';

test('Official singleton is closed by default, service-only, exact-bound and not reusable after refund/restock',async()=>{
  const db=new PGlite();
  const a='11111111-1111-4111-8111-111111111111', b='22222222-2222-4222-8222-222222222222';
  const hash='a'.repeat(64), foreignHash='b'.repeat(64);
  const reserve=(listing=pair,buyer=a,digest=hash)=>db.query('select id from public.reserve_official_first_sale($1,$2,$3)',[listing,buyer,digest]);
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role;
     create table public.orders(id uuid primary key default gen_random_uuid(),listing_id uuid,
       buyer_id uuid,amount_cents int,is_official boolean,payment_livemode boolean,fee_cents int,
       stripe_account_id text,status text,checkout_expires_at timestamptz);
     create table public.test_stock(price int);
     insert into public.test_stock values(4901);
     create function public.reserve_official_live_checkout(p_user uuid,p_listing uuid)
     returns public.orders language plpgsql as $fn$ declare o public.orders;
     begin insert into public.orders(listing_id,buyer_id,amount_cents,is_official,payment_livemode,fee_cents,stripe_account_id,status,checkout_expires_at)
     values(p_listing,p_user,(select price from public.test_stock),true,true,0,'','pending',clock_timestamp()+interval '10 minutes')
     returning * into o;return o;end $fn$;`);
    await db.exec(readFileSync(new URL('../supabase/release-candidates/soldkicks-official-first-sale.sql',import.meta.url),'utf8'));
    await assert.rejects(reserve(),/unavailable/);
    await db.query('update soldkicks_official_first_sale.claim set intake_open=true,buyer_id=$1,ship_to_sha256=$2',[a,hash]);
    await db.exec('set role anon');
    await assert.rejects(reserve(),/permission denied/);
    await db.exec('reset role;set role service_role');
    await assert.rejects(db.query('select * from soldkicks_official_first_sale.claim'),/permission denied/);
    await assert.rejects(reserve(pair,b),/unavailable/);
    await assert.rejects(reserve(b),/unavailable/);
    await assert.rejects(reserve(pair,a,foreignHash),/unavailable/);
    await assert.rejects(reserve(),/unavailable/);
    await db.exec('reset role;update public.test_stock set price=4900');
    const count=async()=>Number((await db.query('select count(*) from public.orders')).rows[0].count);
    assert.equal(await count(),0,'wrong amount rolls back order insert and claim');
    await db.query("insert into public.orders(listing_id,buyer_id,is_official,payment_livemode,status) values($1,$2,true,true,'pending')",[pair,a]);
    await assert.rejects(reserve(),/unavailable/);
    await db.exec('delete from public.orders;set role service_role');
    const [first,again]=await Promise.all([reserve(),reserve()]);
    assert.equal(first.rows[0].id,again.rows[0].id);
    await db.exec("reset role;update public.orders set status='refunded';update public.test_stock set price=4900");
    await assert.rejects(reserve(),/unavailable/);
    assert.equal(await count(),1);
    await db.exec("update public.orders set status='pending',checkout_expires_at=now()-interval '1 second'");
    await assert.rejects(reserve(),/unavailable/);
    await assert.rejects(db.exec('delete from public.orders'),/foreign key/i);
    assert.equal(await count(),1);
  }finally{await db.close();}
});
