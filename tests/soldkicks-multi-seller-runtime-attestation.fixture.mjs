import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const sql=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const candidate=n=>sql('../supabase/release-candidates/soldkicks-'+n+'.sql');
const db=new PGlite(),platform='acct_1UhWcfL3kS8Xmdg8';
try{
 await db.exec(sql('./fixtures/soldkicks-auction-production/baseline.sql'));
 await db.exec(sql('./fixtures/soldkicks-auction-production/production-triggers.sql'));
 await db.exec('create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean default false);');
 await db.exec("insert into public.marketplace_profiles(id,username) values('00000000-0000-4000-8000-000000000001','fixture-pilot'); insert into public.soldkicks_live_direct_seller_pilot(profile_id,consent_version,consent_at,stripe_account_id) values('00000000-0000-4000-8000-000000000001','soldkicks-live-direct-onboarding-v1',now(),'acct_1Uk6uMQ6vSdwFPCm');");
 await db.exec("set soldkicks.auction_claims_install_scope='aloahvgxogdhyflipppr:canonical-claims-only-v1';");
 for(const name of ['claims-bootstrap','due-round','writer','pipeline','durable-settlement','order-handoff','stock-gate','legacy-fence','pilot-host'])
   await db.exec(candidate('live-direct-auction-'+name));
 for(const name of ['auction-enrollment','admission-v1','live-auction-writers','live-terminal','live-winner-auth','live-browser','live-entry-holds','live-stock-release','order-evidence','live-scheduler'])
   await db.exec(candidate('multi-seller-'+name));
 const mig=candidate('multi-seller-runtime-attestation');
 await assert.rejects(db.exec(mig),/Run only on the closed/);
 await db.exec("rollback; set soldkicks.multi_seller_runtime_install_scope='aloahvgxogdhyflipppr:multi-seller-attestation-v1';");
 await db.exec(mig);
 await db.exec(candidate('multi-seller-launch-status'));
 const launch=async sha=>(await db.query('select public.soldkicks_auction_read_multi_seller_launch_status($1) as result',[sha])).rows[0].result;
 const sha='a'.repeat(40);
 assert.deepEqual(await launch(sha),{sellerOnboarding:false,liveAuctions:false});
 for(const role of ['anon','authenticated']){
   await db.exec('set role '+role);
   await assert.rejects(launch(sha),/permission denied/);
   await db.exec('reset role');
 }
 const attest=async(p,k=platform)=>(await db.query('select public.soldkicks_auction_multi_live_assert_scope($1,$2) as result',[k,p])).rows[0].result;
 for(const p of ['worker','settlement','scheduler','browser','winner_auth']) assert.equal(await attest(p),null);
 await db.exec('set role service_role');
 assert.deepEqual(await launch(sha),{sellerOnboarding:false,liveAuctions:false});
 await assert.rejects(db.exec('update soldkicks_auction_direct.multi_live_runtime_evidence set deployment_sha=repeat(\'a\',40)'),/permission denied/);
 assert.equal(await attest('settlement'),null);
 await db.exec("reset role; update soldkicks_auction_direct.multi_live_runtime_evidence set deployment_sha=repeat('a',40),scheduler_credentials_checked_at=now()");
 assert.equal(await attest('worker'),null);
 assert.equal((await attest('scheduler')).purpose,'scheduler');
 await db.exec('update soldkicks_auction_direct.multi_live_runtime_evidence set settlement_verified_at=now(),scheduler_verified_at=now()');
 assert.equal((await attest('worker')).deploymentSha,'a'.repeat(40));
 assert.equal(await attest('browser'),null);
 await db.exec('update soldkicks_auction_direct.multi_seller_mode set onboarding_open=true, round_mapping_open=true; update soldkicks_auction_direct.multi_seller_admission_control_v1 set preparation_open=true; update soldkicks_auction_direct.multi_live_writer_control set intake_open=true');
 assert.deepEqual(await launch(sha),{sellerOnboarding:true,liveAuctions:false});
 await db.exec('update soldkicks_auction_direct.multi_live_runtime_evidence set browser_verified_at=now()');
 assert.deepEqual(await launch(sha),{sellerOnboarding:true,liveAuctions:true});
 assert.deepEqual(await launch('b'.repeat(40)),{sellerOnboarding:true,liveAuctions:false});
 assert.equal((await attest('browser')).purpose,'browser');
 assert.equal((await attest('winner_auth')).purpose,'winner_auth');
 assert.equal(await attest('browser','acct_Wrong'),null);
 await db.exec('alter table public.orders disable trigger multi_live_order_integrity');
 assert.equal(await attest('worker'),null);
 assert.deepEqual(await launch(sha),{sellerOnboarding:true,liveAuctions:false});
 await db.exec('alter table public.orders enable trigger multi_live_order_integrity');
 await db.exec('grant execute on function public.soldkicks_auction_multi_live_write_bid(uuid,uuid,uuid,integer) to anon');
 assert.equal(await attest('settlement'),null);
}finally{await db.close();}
