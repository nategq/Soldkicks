import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
const sql=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const candidate=n=>sql('../supabase/release-candidates/soldkicks-'+n+'.sql');
const db=new PGlite();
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
 await db.exec(candidate('phase2-live-room-merch'));
 const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
 const [host,other,room,slot1,slot2,fixed,foreign]=[10,11,12,13,14,15,16].map(id);
 await db.query("insert into public.marketplace_profiles(id,username) values($1,'merch-host'),($2,'other-host')",[host,other]);
 await db.query("insert into public.live_streams(id,seller_id,title) values($1,$2,'Merch fixture')",[room,host]);
 for(const [item,seller,kind,model] of [[slot1,host,'live_auction','Queue First'],[slot2,host,'live_auction','Queue Second'],[fixed,host,'buy_now','Fixed Pair'],[foreign,other,'buy_now','Other Pair']]){
   await db.query(`insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,size_system,photo_urls,
    listing_type,status,price_cents,retail_price_cents,condition) values($1,$2,'Fixture',$3,44,'EU',array['https://example.test/photo.webp'],$4,$5,3500,9000,'VNDS')`,
    [item,seller,model,kind,kind==='buy_now'?'active':'queued']);
 }
 const read=async(actor=null)=>(await db.query('select public.soldkicks_live_room_merch_read($1,$2) result',[room,actor])).rows[0].result;
 const write=async(actor,action,ids)=>(await db.query('select public.soldkicks_live_room_merch_write($1,$2,$3,$4) result',[room,actor,action,ids])).rows[0].result;
 assert.equal(await read(),null,'preparing rooms are not public');
 assert.equal(await read(other),null);
 assert.equal((await read(host)).queueOptions.length,2);
 assert.equal(await write(other,'queue',[slot1]),false);
 assert.equal(await write(host,'queue',[slot1,slot1]),false);
 assert.equal(await write(host,'queue',[fixed]),false);
 assert.equal(await write(host,'buy_now',[slot1]),false);
 assert.equal(await write(host,'buy_now',[foreign]),false);
 assert.equal(await write(host,'queue',[slot2,slot1]),true);
 assert.equal(await write(host,'buy_now',[fixed]),true);
 await db.query("update public.live_streams set status='live' where id=$1",[room]);
 const pub=await read();
 assert.deepEqual(pub.queue.map(x=>x.id),[slot2,slot1]);
 assert.equal(pub.queueOptions,null);assert.equal(pub.buyNowOptions,null);
 assert.equal((await read(other)).queueOptions,null);
 assert.deepEqual(pub.buyNow,{id:fixed,brand:'Fixture',model:'Fixed Pair',condition:'VNDS',size:44,sizeSystem:'EU',sizing:null,photo:'https://example.test/photo.webp',priceCents:3500,retailCents:9000});
 assert.deepEqual((await db.query("select pinned_listing_id from public.live_streams where id=$1",[room])).rows,[{pinned_listing_id:null}]);
 const privileges=(await db.query(`select has_function_privilege('anon','public.soldkicks_live_room_merch_read(uuid,uuid)','execute') anon,
     has_function_privilege('authenticated','public.soldkicks_live_room_merch_write(uuid,uuid,text,uuid[])','execute') authed,
     has_function_privilege('service_role','public.soldkicks_live_room_merch_write(uuid,uuid,text,uuid[])','execute') server`)).rows[0];
 assert.deepEqual(privileges,{anon:false,authed:false,server:true});
 await assert.rejects(db.exec("set role authenticated; select * from soldkicks_live_room_merch.selections;"),/permission denied/);
 await db.exec("reset role;");
 await db.query("insert into public.orders(listing_id,buyer_id,seller_id,amount_cents,fee_cents,stripe_account_id,checkout_expires_at) values($1,$2,$3,3500,245,'acct_MerchFixture',now()+interval '30 minutes')",[fixed,other,host]);
 assert.equal((await read()).buyNow,null,'another checkout is already in progress');
 assert.equal(await write(host,'buy_now',[fixed]),false);
 await db.query("update public.orders set status='expired' where listing_id=$1",[fixed]);
 assert.equal((await read()).buyNow.id,fixed);
 await db.query("update public.sneaker_listings set status='sold' where id=$1",[fixed]);
 assert.equal((await read()).buyNow,null);
 assert.equal(await write(host,'buy_now',[fixed]),false);
 await db.query("update public.sneaker_listings set moderated_at=now() where id=$1",[slot1]);
 assert.deepEqual((await read()).queue.map(x=>x.id),[slot2]);
 assert.equal(await write(host,'queue',[slot1]),false);
 assert.equal(await write(host,'queue',[]),true);
 assert.equal((await read()).queue.length,0);
 await db.query("update public.live_streams set status='ended',moderation_ended_at=now() where id=$1",[room]);
 assert.equal(await read(),null);
 assert.equal(await write(host,'buy_now',[]),false);
 console.log('Room merch SQL: ordered guest projection, owner writes, separate auction pin, sold/moderated filtering, and role isolation verified.');
}finally{await db.close();}
