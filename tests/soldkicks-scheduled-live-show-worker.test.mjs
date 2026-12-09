import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const testKey=Symbol.for('soldkicks.scheduled-live-show-fixture');
const wire=source=>'data:text/javascript,'+encodeURIComponent(source);
const hook=registerHooks({resolve(name,ctx,next){
  if(name==='server-only')return {shortCircuit:true,url:wire('export {};')};
  if(name==='@/lib/server')return {shortCircuit:true,url:wire('export const admin=()=>globalThis[Symbol.for("soldkicks.scheduled-live-show-fixture")].db;')};
  if(name==='@/lib/marketplace-notifications')return {shortCircuit:true,url:wire('export const notifyMarketplace=job=>globalThis[Symbol.for("soldkicks.scheduled-live-show-fixture")].notify(job);')};
  if(name==='@/lib/scheduled-live-show-copy.mjs')return {shortCircuit:true,url:new URL('../src/lib/scheduled-live-show-copy.mjs',import.meta.url).href};
  return next(name,ctx);
}});
let run;
try{({processScheduledShowAlerts:run}=await import('../src/lib/scheduled-live-show-worker.ts'));}
finally{hook.deregister();}

const job={show_id:'11111111-1111-4111-8111-111111111111',buyer_id:'22222222-2222-4222-8222-222222222222',
  room_id:'33333333-3333-4333-8333-333333333333',title:'Fixture show'};

test('email worker never dispatches on Preview, rechecks consent, and retains retryable work',async t=>{
  const prevMode=process.env.VERCEL_ENV,prevPause=process.env.SOLDKICKS_NOTIFICATIONS_PAUSED;
  t.after(()=>{
    if(prevMode===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=prevMode;
    if(prevPause===undefined)delete process.env.SOLDKICKS_NOTIFICATIONS_PAUSED;else process.env.SOLDKICKS_NOTIFICATIONS_PAUSED=prevPause;
    delete globalThis[testKey];
  });
  const calls=[], notices=[];
  let consent=false, status='retry';
  globalThis[testKey]={
    db:{rpc(name,params){calls.push([name,params]);return {abortSignal:async()=>{
      if(name==='soldkicks_claim_show_emails')return {data:[job],error:null};
      if(name==='soldkicks_should_send_show_email')return {data:consent,error:null};
      if(name==='soldkicks_finish_show_email')return {data:null,error:null};
      throw Error('Unexpected RPC');
    }};}},
    notify:async notice=>{notices.push(notice);return status;},
  };
  process.env.VERCEL_ENV='preview';
  await run(job.room_id);
  assert.deepEqual(calls,[]);
  process.env.VERCEL_ENV='production';
  process.env.SOLDKICKS_NOTIFICATIONS_PAUSED='true';
  await run(job.room_id);
  assert.deepEqual(calls,[]);
  delete process.env.SOLDKICKS_NOTIFICATIONS_PAUSED;
  await run(job.room_id);
  assert.deepEqual(calls.map(([name])=>name),['soldkicks_claim_show_emails','soldkicks_should_send_show_email']);
  assert.deepEqual(calls[0][1],{p_room:job.room_id});
  assert.deepEqual(notices,[]);
  calls.length=0;consent=true;
  await run();
  assert.deepEqual(calls.map(([name])=>name),['soldkicks_claim_show_emails','soldkicks_should_send_show_email']);
  assert.equal(notices[0].eventId,job.show_id);
  calls.length=0;status='sent';
  await run();
  assert.deepEqual(calls.at(-1),['soldkicks_finish_show_email',{p_show:job.show_id,p_buyer:job.buyer_id}]);
  assert.deepEqual(notices[0],notices[1]);
});
