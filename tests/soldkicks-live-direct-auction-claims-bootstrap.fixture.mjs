import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const sql=name=>readFile(new URL('../supabase/release-candidates/soldkicks-live-direct-auction-'+name+'.sql',import.meta.url),'utf8');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [round,room,lot,seller,buyer,consent,bid,other]=[1,2,3,4,5,6,7,8].map(id);
const liveSeller='acct_1Uk6uMQ6vSdwFPCm';
test('canonical bootstrap is inert and private, then existing due/attempt RPCs freeze exactly one authorized winner',async t=>{
 const {PGlite}=await import(process.env.SOLDKICKS_TEST_PGLITE??'@electric-sql/pglite');
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create role anon;create role authenticated;create role service_role;
  create table public.marketplace_profiles(id uuid primary key,stripe_account_id text);
  create table public.soldkicks_live_direct_seller_pilot(profile_id uuid primary key,stripe_account_id text,consent_at timestamptz,consent_version text);
  create table public.sneaker_listings(id uuid primary key,seller_id uuid,is_official boolean);
  create table public.orders(sentinel text);
  insert into public.orders values('preserved');`);
 const text=await sql('claims-bootstrap');
 await assert.rejects(db.exec(text),/No reviewed canonical/);await db.exec('rollback');
 await db.exec("set soldkicks.auction_claims_install_scope='aloahvgxogdhyflipppr:canonical-claims-only-v1'");
 await assert.rejects(db.exec(text),/Missing exact separately approved/);await db.exec('rollback');
 await db.query('insert into public.marketplace_profiles(id) values($1),($2),($3)',[seller,buyer,other]);
 await db.query("insert into public.soldkicks_live_direct_seller_pilot values($1,$2,now(),'soldkicks-live-direct-onboarding-v1')",[seller,liveSeller]);
 await db.exec('create schema soldkicks_winner_qa');
 await assert.rejects(db.exec(text),/Sandbox or existing/);await db.exec('rollback; drop schema soldkicks_winner_qa');
 await db.exec(text);
 assert.deepEqual((await db.query('select * from soldkicks_auction_direct.claims')).rows,[]);
 assert.deepEqual((await db.query('select * from public.orders')).rows,[{sentinel:'preserved'}]);
 assert.equal((await db.query("select to_regprocedure('public.soldkicks_auction_acquire_due_round(uuid)') is null as off")).rows[0].off,true);
 assert.equal((await db.query("select relrowsecurity from pg_class where oid='soldkicks_auction_direct.claims'::regclass")).rows[0].relrowsecurity,true);
 for(const role of ['anon','authenticated','service_role']){
   await db.exec('set role '+role);
   await assert.rejects(db.query('select * from soldkicks_auction_direct.claims'),/permission denied/);
   await db.exec('reset role');
 }
 await assert.rejects(db.query(`insert into soldkicks_auction_direct.claims(round_id,bid_id,claim_key,consent_id,buyer_id,seller_id,seller_account,amount_cents)
   values($1,$2,$3,$4,$5,$6,$7,1700)`,[round,bid,id(9),consent,buyer,other,liveSeller]),/Unqualified/);
 for(const name of ['due-round','durable-settlement'])await db.exec(await sql(name));
 await db.query(`insert into soldkicks_auction_direct.due_rounds(round_id,room_id,listing_id,seller_id,seller_account,opened_at,closes_at)
    values($1,$2,$3,$4,$5,clock_timestamp()-interval '1 second',clock_timestamp()+interval '400 milliseconds')`,[round,room,lot,seller,liveSeller]);
 await db.query(`insert into soldkicks_auction_direct.entry_evidence(round_id,buyer_id,consent_id,seller_account,intent_id,currency,
  authorized_cents,released_cents,captured_cents,livemode,checked_at) values($1,$2,$3,$4,'pi_FixtureEntry','usd',1000,1000,0,true,clock_timestamp())`,
 [round,buyer,consent,liveSeller]);
 await db.query(`insert into soldkicks_auction_direct.accepted_bids(bid_id,round_id,buyer_id,consent_id,amount_cents)
  values($1,$2,$3,$4,1733)`,[bid,round,buyer,consent]);
 await new Promise(resolve=>setTimeout(resolve,450));
 await db.exec('set role service_role');
 const rpc=async(q,a)=>(await db.query(q,a)).rows[0].v;
 const c=await rpc('select public.soldkicks_auction_acquire_due_round($1) v',[round]);
 assert.equal(c.outcome,'claimed');
 const reserve=await rpc('select public.soldkicks_auction_reserve_provider_lane($1,$2,$3,$4,$5) v',
   [round,c.claimKey,'create','soldkicks-auction-v1-create-'+'a'.repeat(64),null]);
 assert.equal(reserve,true);
 const bind=intent=>rpc('select public.soldkicks_auction_bind_provider_intent($1,$2,$3) v',[round,c.claimKey,intent]);
 assert.equal(await bind('pi_FixtureWinner'),true);assert.equal(await bind('pi_FixtureWinner'),true);
 assert.equal(await bind('pi_FixtureSwap'),false);
 assert.equal((await rpc('select public.soldkicks_auction_acquire_due_round($1) v',[round])).claimKey,c.claimKey);
 await db.exec('reset role');
 const stored=await db.query('select amount_cents,fee_cents,stripe_intent,bound_at is not null as bound from soldkicks_auction_direct.claims');
 assert.deepEqual(stored.rows,[{amount_cents:1733,fee_cents:121,stripe_intent:'pi_FixtureWinner',bound:true}]);
 await assert.rejects(db.query('update soldkicks_auction_direct.claims set amount_cents=1'),/immutable/);
 await assert.rejects(db.query("update soldkicks_auction_direct.claims set stripe_intent=null,state='reserved',bound_at=null"),/immutable/);
 await assert.rejects(db.query('delete from soldkicks_auction_direct.claims'),/retained/);
 assert.deepEqual((await db.query('select * from public.orders')).rows,[{sentinel:'preserved'}]);
});
