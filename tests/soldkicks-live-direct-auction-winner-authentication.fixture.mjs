// Synthetic fixture using reconstructed constraints and selected legacy triggers. No production data or connection.
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import fs from 'node:fs';
const moderatorDefinition="(p_actor uuid,p_admin_email text)\nreturns void language plpgsql security definer set search_path='' as $$\nbegin\n  if p_actor is null or nullif(btrim(p_admin_email),'') is null or not exists(\n    select 1 from auth.users u where u.id=p_actor\n      and lower(u.email)=lower(btrim(p_admin_email))\n      and nullif(to_jsonb(u)->>'email_confirmed_at','') is not null\n  ) then raise exception 'Administrator authorization is required'; end if;\nend $$;\n\n";
const db=new PGlite();
await db.exec(fs.readFileSync(new URL('./fixtures/soldkicks-auction-production/baseline.sql',import.meta.url),'utf8'));
await db.exec(fs.readFileSync(new URL('./fixtures/soldkicks-auction-production/production-triggers.sql',import.meta.url),'utf8'));
await db.exec(`insert into marketplace_profiles(id,username) values('9ed2292f-23c8-45e7-befd-1af15b9d43f6','fixture-host');
insert into soldkicks_live_direct_seller_pilot(profile_id,consent_version,consent_at,stripe_account_id)
values('9ed2292f-23c8-45e7-befd-1af15b9d43f6','soldkicks-live-direct-onboarding-v1',now(),'acct_1Uk6uMQ6vSdwFPCm');
set soldkicks.auction_claims_install_scope='aloahvgxogdhyflipppr:canonical-claims-only-v1';`);
await db.exec(`create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
create function public.require_marketplace_moderator${moderatorDefinition}`);
const order=['claims-bootstrap','due-round','writer','pipeline','durable-settlement','order-handoff','stock-gate','legacy-fence',
  'pilot-host','buyer-setup','buyer-shipping','terminal-entry','terminal-release','scheduler','actor-projection','paid-moderation-quarantine','quarantined-refund-record','winner-authentication'];
for(const n of order){try{await db.exec(fs.readFileSync(new URL('../supabase/release-candidates/soldkicks-live-direct-auction-'+n+'.sql',import.meta.url),'utf8'));}catch(e){console.error('fail',n,e.message,e.detail,e.where);process.exit(1)}}
assert.deepEqual((await db.query(`select
 (select count(*) from pg_tables where schemaname='soldkicks_auction_direct') tables,
 (select count(*) from pg_tables where schemaname='soldkicks_auction_direct' and rowsecurity) rls,
 (select count(*) from pg_proc where proname like 'soldkicks_auction_%' and has_function_privilege('authenticated',oid,'EXECUTE')) auth_fn,
 (select count(*) from pg_proc where proname like 'soldkicks_auction_%' and has_function_privilege('anon',oid,'EXECUTE')) anon_fn`)).rows,[{tables:21,rls:21,auth_fn:0,anon_fn:0}]);

const host='9ed2292f-23c8-45e7-befd-1af15b9d43f6',buyers=['00000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000010'];
const account='acct_1Uk6uMQ6vSdwFPCm',room='00000000-0000-4000-8000-000000000011',listing='00000000-0000-4000-8000-000000000020';
await db.query("insert into marketplace_profiles(id,username) values($1,'fixture-a'),($2,'fixture-b')",buyers);
const rpc=async(name,args)=>(await db.query('select public.soldkicks_auction_'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as v',args)).rows[0].v;
 await db.query("insert into public.live_streams(id,seller_id,status,title) values($1,$2,'preparing','Synthetic fixture')",[room,host]);
 await db.query(`insert into public.sneaker_listings
  (id,seller_id,listing_type,status,photo_urls,price_cents,brand,model_name,us_size,size_system)
  values($1,$2,'live_auction','queued',array['shoe.webp'],500,'Fixture','Auction sneaker',10,'US')`,[listing,host]);
 const hostOp=(operation,round=null,item=null,amount=null)=>rpc('pilot_host',[operation,host,account,room,round,item,amount,...(operation==='open_broadcast'?buyers:[])]);
 assert.equal((await hostOp('open_broadcast')).state,'live');
 const {roundId:round}=await hostOp('prepare',null,listing,1300);
 const addr={name:'Synthetic Buyer',address:{line1:'1 Fixture Lane',city:'Fixture City',state:'NY',postal_code:'11111',country:'US'}};
 const view=actor=>rpc('read_actor_view',[room,actor,host,account]);
 const lease=[];
 for(const [i,buyer] of buyers.entries()){
   const customer='cus_Fixture'+i,session='cs_live_Fixture'+i,method='pm_Fixture'+i;
   const setup=await rpc('reserve_buyer_setup',[room,round,buyer,customer,'soldkicks-direct-auction-card-v1']);
   assert.equal(await rpc('bind_buyer_setup',[room,round,buyer,setup.consentId,'cs_test_Forbidden']),false);
   assert.equal(await rpc('bind_buyer_setup',[room,round,buyer,setup.consentId,session]),true);
   assert.equal(await rpc('mark_buyer_setup_ready',[room,round,buyer,setup.consentId,session,'seti_Fixture'+i,method]),true);
   assert.equal((await view(buyer)).readyToBid,false);
   assert.equal(await rpc('save_actor_shipping',[room,round,buyer,host,account,addr]),true);
   assert.equal((await view(buyer)).readyToBid,true);
   assert.equal((await view(host)).readyCount,i+1);
   lease.push({buyer,consent:setup.consentId,customer,method});
 }
 const published=await hostOp('start',round);
 assert.equal(published.state,'open');
 for(const [i,{buyer,consent,customer,method}] of lease.entries()){
   const attempt=await rpc('reserve_entry',[round,buyer,consent,account,customer,method]);
   assert.equal(attempt.outcome,'reserved');
   const values=[round,buyer,attempt.attemptKey,account,customer,method,'pi_EntryFixture'+i,
    'canceled','usd',1000,1000,0];
   assert.equal((await rpc('record_released_entry',[...values,false,new Date().toISOString()])).outcome,'invalid_proof');
   assert.equal((await rpc('record_released_entry',[...values,true,new Date().toISOString()])).outcome,'released');
   const bid='00000000-0000-4000-8000-00000000000'+(i+1);
   assert.equal((await rpc('write_verified_bid',[round,buyer,bid,1300+i*100])).outcome,'accepted');
 }
 assert.equal((await rpc('acquire_mapped_round',[room,round])).outcome,'not_due');
 // Discardable fixture only: advance time without waiting five minutes.
 await db.exec('alter table soldkicks_auction_direct.due_rounds disable trigger soldkicks_direct_due_round_fence');
 await db.query("update soldkicks_auction_direct.due_rounds set closes_at=clock_timestamp() where round_id=$1",[round]);
 await db.exec('alter table soldkicks_auction_direct.due_rounds enable trigger soldkicks_direct_due_round_fence');
 assert.equal((await db.query('select * from public.soldkicks_auction_list_due_mapped_pilot_rounds($1,$2,3)',[host,account])).rows.length,1);
 const claim=await rpc('acquire_mapped_round',[room,round]);
 assert.equal(claim.outcome,'claimed');
 const winner=await rpc('read_exact_claim',[round,claim.claimKey]);
 assert.equal(winner.buyerId,buyers[1]);assert.equal(winner.amountCents,1400);assert.equal(winner.feeCents,98);
 assert.equal(await rpc('reserve_provider_lane',[round,claim.claimKey,'create','soldkicks-auction-v1-create-'+'a'.repeat(64),null]),true);
 assert.equal(await rpc('bind_provider_intent',[round,claim.claimKey,'pi_WinnerFixture']),true);
 const paid=[round,claim.claimKey,'evt_FixtureSignedWin','pi_WinnerFixture','paid_order'];
const recover=(buyer=buyers[1],exactRoom=room)=>rpc('read_winner_auth_claim',[exactRoom,round,buyer]);
const key='soldkicks-win-auth-v1-'+'a'.repeat(64);
const reserve=(args=[room,round,buyers[1],claim.claimKey,'pi_WinnerFixture',key])=>rpc('reserve_winner_auth',args);
await db.exec('set role authenticated');
await assert.rejects(recover(),/permission denied/);
await db.exec('reset role; set role service_role');
assert.equal(await recover(buyers[0]),null);
assert.equal(await recover(host),null);
assert.equal(await recover(buyers[1],listing),null);
assert.equal((await recover()).intentId,'pi_WinnerFixture');
assert.equal(await reserve([room,round,buyers[0],claim.claimKey,'pi_WinnerFixture',key]),false);
assert.equal(await reserve([room,round,buyers[1],claim.claimKey,'pi_OtherIntent',key]),false);
assert.equal(await reserve(),true);
assert.equal(await reserve(),true);
assert.equal(await reserve([room,round,buyers[1],claim.claimKey,'pi_WinnerFixture','soldkicks-win-auth-v1-'+'b'.repeat(64)]),false);
await assert.rejects(db.query('select * from soldkicks_auction_direct.winner_auth_attempts'),/permission denied/);
await db.exec('reset role');
assert.equal((await db.query("select count(*)::integer as n from soldkicks_auction_direct.winner_auth_attempts")).rows[0].n,1);
await db.query('update public.sneaker_listings set moderated_at=now() where id=$1',[listing]);
assert.equal(await recover(),null);
assert.equal(await reserve(),false);
await db.query('update public.sneaker_listings set moderated_at=null where id=$1',[listing]);
await db.exec("update soldkicks_auction_direct.winner_auth_attempts set created_at=now()-interval '12 hours',expires_at=now()-interval '2 hours'");
assert.equal(await reserve(),false);
assert.equal(await rpc('consume_verified_terminal',paid),'applied');
assert.equal(await recover(),null);
assert.equal(await reserve(),false);
assert.equal(await rpc('consume_verified_terminal',paid),'duplicate');
assert.equal((await db.query("select count(*)::integer as n from public.orders")).rows[0].n,1);
await db.close();
console.log('winner authentication SQL fixture passed');
