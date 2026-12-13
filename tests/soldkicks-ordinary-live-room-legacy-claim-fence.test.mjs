import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const scope='soldkicks_ordinary_auction_review.scopes';
const legacy='soldkicks_auction_multi_test';
const seller=id(1),room=id(2),listing=id(3),ordinary=id(4),old=id(5),unready=id(6);
const acct='acct_fixture';
const sql=async(name)=>readFile(new URL('../supabase/release-candidates/soldkicks-ordinary-'+name+'.sql',import.meta.url),'utf8');

test('ordinary tagging and legacy settlement are mutually exclusive, with untagged rounds unchanged',async()=>{
  const db=new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema ${legacy};
      create table ${legacy}.scope(singleton boolean,database_ref text,platform text,livemode boolean);
      insert into ${legacy}.scope values(true,'uorfkmptxsgwdkezacyc','acct_1UhOA1LgC2aFSiLC',false);
      create table ${legacy}.due_rounds(round_id uuid primary key, room_id uuid, listing_id uuid,
        seller_id uuid, seller_account text, opened_at timestamptz, closes_at timestamptz, state text);
      create table ${legacy}.claims(round_id uuid primary key);
      create table public.ordinary_buy_now_sellers(user_id uuid,stripe_account_id text,
        ready boolean, livemode boolean, terms_version text);`);
    await db.exec(await sql('auction-consent-and-claims'));
    const candidate=await sql('live-room-legacy-claim-fence');
    await assert.rejects(db.exec(candidate),/Not an approved/);
    await db.exec(`rollback; set soldkicks.ordinary_live_claim_fence_install='uorfkmptxsgwdkezacyc:stripe-test:ordinary-live-room'`);
    await db.exec(candidate);
    await db.query(`insert into ${legacy}.due_rounds values
      ($1,$4,$5,$6,$7,now()-interval '1 minute',now()+interval '5 minutes','open'),
      ($2,$4,$5,$6,$7,now()-interval '1 minute',now()+interval '5 minutes','open'),
      ($3,$4,$5,$6,$7,now()-interval '1 minute',now()+interval '5 minutes','open')`,
    [ordinary,old,unready,room,listing,seller,acct]);
    await db.query("insert into public.ordinary_buy_now_sellers values($1,$2,true,false,'2026-12-12-direct-v1')",[seller,acct]);
    const tag=(round,roomId=room)=>db.query(`insert into ${scope}
        select 'ordinary_live_room',round_id,listing_id,$2,seller_id,seller_account,opened_at,closes_at,false
        from ${legacy}.due_rounds where round_id=$1`,[round,roomId]);
    await assert.rejects(tag(ordinary,id(9)),/exact unclaimed/);
    await tag(ordinary);
    await assert.rejects(db.query(`insert into ${legacy}.claims values($1)`,[ordinary]),/Legacy settlement unavailable/);
    assert.equal((await db.query(`select state from ${legacy}.due_rounds where round_id=$1`,[ordinary])).rows[0].state,'open');
    await assert.rejects(db.query(`delete from ${scope} where scope_id=$1`,[ordinary]),/scope is immutable/);
    await assert.rejects(db.query(`update ${scope} set lane='ordinary_storefront' where scope_id=$1`,[ordinary]),/scope is immutable/);
    await db.query(`insert into ${legacy}.claims values($1)`,[old]);
    await assert.rejects(tag(old),/exact unclaimed/);
    await db.query('update public.ordinary_buy_now_sellers set ready=false');
    await assert.rejects(tag(unready),/No verified ordinary/);
    assert.deepEqual((await db.query(`select round_id from ${legacy}.claims`)).rows,[{round_id:old}]);
  } finally {await db.close();}
});
