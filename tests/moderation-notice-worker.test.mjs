import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const job={audit_id:'ab000000-1111-4111-8111-000000000001',user_id:'cd000000-1111-4111-8111-000000000001',
  kind:'warn_live',reason:'Fixture: not suitable for the room',restriction:null,duration:null,expires_at:null,lease:'fixture-lease'};
const state=globalThis.__moderationNoticeWorker={sent:[],finished:[],rows:[job],error:null};
const data=s=>'data:text/javascript,'+encodeURIComponent(s);
const hooks=registerHooks({resolve(spec,ctx,next){
  const mocks={
    'server-only':data('export {}'),
    '@/lib/server':data(`const s=globalThis.__moderationNoticeWorker;export const admin=()=>({rpc(name,args){
      return {abortSignal(){if(name==='claim_marketplace_moderation_notices')return {data:s.rows,error:null};
      if(name==='finish_marketplace_moderation_notice'){s.finished.push(args);return {data:true,error:null};}
      throw new Error(name);}};
    }});`),
    './marketplace-notifications':data(`const s=globalThis.__moderationNoticeWorker;export const notifyMarketplace=async x=>{
      s.sent.push(x);if(s.error)throw s.error;return 'sent';};`),
    './moderation-notice-policy':new URL('../src/lib/moderation-notice-policy.ts',import.meta.url).href,
  };
  return next(ctx.parentURL?.endsWith('moderation-notice-worker.ts')&&spec in mocks?mocks[spec]:spec,ctx);
}});
const {runModerationNoticeWorker}=await import('../src/lib/moderation-notice-worker.ts');
hooks.deregister();

test('moderation notice worker uses exact recipient and audit key and records a bounded lease outcome', async()=>{
  assert.deepEqual(await runModerationNoticeWorker(),{claimed:1,sent:1,retrying:0,skipped:0});
  assert.equal(state.sent.at(-1).userId,job.user_id);
  assert.equal(state.sent.at(-1).eventId,job.audit_id);
  assert.match(state.sent.at(-1).message,/Fixture: not suitable/);
  assert.deepEqual(state.finished.at(-1),{p_audit:job.audit_id,p_lease:job.lease,p_result:'sent'});
  state.error=new Error('provider temporarily offline');
  assert.deepEqual(await runModerationNoticeWorker(),{claimed:1,sent:0,retrying:1,skipped:0});
  assert.equal(state.finished.at(-1).p_result,'retry');
  state.rows=[];
  assert.deepEqual(await runModerationNoticeWorker(),{claimed:0,sent:0,retrying:0,skipped:0});
});
