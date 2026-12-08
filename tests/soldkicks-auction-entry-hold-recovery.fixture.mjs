import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pilotSellerAccount as account,pilotSellerProfile as seller} from '../src/lib/soldkicks-auction-worker-http.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
test('entry DB binds exactly one Intent before proof; leases abandoned holds after close even if prior attempt lost',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 const load=p=>readFile(new URL(p,import.meta.url),'utf8');
 await db.exec(await load('./due-round-739ccdf-schema-fixture.sql'));
 for(const n of ['due-round','writer','entry-hold-recovery'])
   await db.exec(await load('../supabase/release-candidates/soldkicks-live-direct-auction-'+n+'.sql'));
 const round=id(1),buyer=id(2),consent=id(3),intent='pi_ExactPilotHold',customer='cus_ExactBuyer',pm='pm_ExactBuyerCard';
 await db.query(`insert into soldkicks_auction_direct.due_rounds
  (round_id,room_id,listing_id,seller_id,seller_account,opened_at,closes_at,state)
  values ($1,$2,$3,$4,$5,clock_timestamp()-interval '20 min',clock_timestamp()+interval '1 sec','open')`,
 [round,id(4),id(5),seller,account]);
 const get=async(q,args=[])=>(await db.query('select '+q+' result',args)).rows[0].result;
 const reserve=()=>get('public.soldkicks_auction_reserve_entry($1,$2,$3,$4,$5,$6)',[round,buyer,consent,account,customer,pm]);
 await db.exec('set role service_role');
 const attempt=(await reserve()).attemptKey;
 const bind=(pi=intent,who=buyer)=>get('public.soldkicks_auction_bind_entry_hold_intent($1,$2,$3,$4,$5,$6,$7,$8)',
   [round,who,consent,attempt,account,customer,pm,pi]);
 const lease=()=>get('public.soldkicks_auction_list_entry_hold_cleanup(3)');
 const finish=(pi=intent)=>get('public.soldkicks_auction_finish_entry_hold_cleanup($1,$2)',[attempt,pi]);
 const recorded=(pi=intent)=>get(`public.soldkicks_auction_record_released_entry($1,$2,$3,$4,$5,$6,$7,
   'canceled','usd',1000,1000,0,true,clock_timestamp()-interval '1 millisecond')`,[
    round,buyer,attempt,account,customer,pm,pi]);
 await db.exec("select pg_sleep(0.01)");
 await assert.rejects(recorded(),/not bound/);
 assert.equal(await bind(intent,id(9)),false);
 assert.equal(await bind(),true);
 assert.equal(await bind(),true);
 assert.equal(await bind('pi_OtherIntent'),false);
 await assert.rejects(recorded('pi_OtherIntent'),/not bound/);
 assert.deepEqual(await lease(),[]);
 assert.equal(await finish(),false);
 await db.exec('reset role');
 await db.query("update soldkicks_auction_direct.entry_attempts set hold_bound_at=clock_timestamp()-interval '3 min'");
 await db.exec('select pg_sleep(1.1)');
 await db.exec('set role authenticated');
 await assert.rejects(lease(),/permission denied/i);
 await assert.rejects(bind(),/permission denied/i);
 await db.exec('reset role; set role service_role');
 assert.equal(await bind(),false);
 assert.deepEqual(await lease(),[{roundId:round,buyerId:buyer,consentId:consent,attemptKey:attempt,
   sellerAccount:account,customerId:customer,paymentMethodId:pm,intentId:intent,entryExpired:true}]);
 assert.deepEqual(await lease(),[]);
 assert.equal(await finish('pi_OtherIntent'),false);
 assert.equal(await finish(),true);
 assert.equal(await finish(),true);
 assert.deepEqual(await lease(),[]);
 assert.equal((await recorded()).outcome,'unavailable');
});
