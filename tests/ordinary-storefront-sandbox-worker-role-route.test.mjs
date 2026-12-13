import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const fixture={
  id:'00000000-0000-4000-8000-000000000021',
  order:'00000000-0000-4000-8000-000000000022',
  host:'soldkicks-fixture-extra-a4a9.vercel.app',
};
const hooks=registerHooks({resolve(spec,ctx,next){
  const syntheticModule=source=>({shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(source)});
  if(spec==='server-only')return syntheticModule('export{}');
  if(spec==='@/lib/server')return syntheticModule(`
    const s=()=>globalThis.__sandboxRoleRoute;
    export async function viewer(){s().calls.push('viewer');return s().viewer}
    export async function db(){return {rpc:async (name,args)=>{
      s().calls.push(['attestation',name,args]);return {data:s().attest,error:null}
    }}}
  `);
  if(spec==='pg')return syntheticModule(`
    const s=()=>globalThis.__sandboxRoleRoute;
    export class Client {
      constructor(config){this.user=config.user;s().calls.push(['connect-config',config]);}
      async connect(){s().calls.push('connect');}
      async query(sql,args){
        s().calls.push(['query',sql,args]);
        if(sql.includes('session_user'))return {rows:[{
          current_role:this.user.replace('_session','_worker'),
          session_role:this.user,role_is_scoped:s().role && !s().invalidUsers.includes(this.user),
        }]};
        return {rows:[]};
      }
      async end(){s().calls.push('end');}
    }
  `);
  if(spec.startsWith('@/lib/ordinary-'))return next(new URL('../src/lib/'+spec.split('/').at(-1)+'.ts',import.meta.url).href,ctx);
  if(ctx.parentURL?.includes('/src/lib/') && /^\.\/ordinary-/.test(spec))return next(spec+'.ts',ctx);
  return next(spec,ctx);
}});
const {POST,runtime}=await import('../src/app/api/sandbox/ordinary-storefront/check-worker-roles/route.ts');
hooks.deregister();

const config={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-auction-review',ORDINARY_AUCTION_PREFLIGHT:'1',
  STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
  VERCEL_URL:fixture.host,VERCEL_PROJECT_ID:'prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx',
  VERCEL_DEPLOYMENT_ID:'dpl_Fixture12345678901234',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
  SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ROLE_PROBE:'1',
  SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ORDER_OPERATOR_ID:fixture.id,
  SOLDKICKS_ORDINARY_STOREFRONT_ORDER_DB_PASSWORD:'synthetic_private_fixture_password',
  SOLDKICKS_ORDINARY_STOREFRONT_ORDER_DB_CA_PEM:'-----BEGIN CERTIFICATE-----\nQQ==\n-----END CERTIFICATE-----',
  SOLDKICKS_ORDINARY_STOREFRONT_CONFIRM_DB_PASSWORD:'different_fixture_confirm_password',
  SOLDKICKS_ORDINARY_STOREFRONT_CAPTURE_DB_CA_PEM:'-----BEGIN CERTIFICATE-----\nQQ==\n-----END CERTIFICATE-----',
  SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_CONFIRM:undefined,SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ORDER_WRITER:undefined,
  ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY:undefined,SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_CONFIRM_KEY:undefined};
const origin='https://'+fixture.host;
const req=({host=origin,from=origin,body=null,search=''}={})=>new Request(
  host+'/api/sandbox/ordinary-storefront/check-worker-roles'+search,{method:'POST',body,headers:from?{origin:from}:{}});
const query=(calls,operation)=>calls.filter(c=>Array.isArray(c)&&c[0]==='query'&&c[1].includes(operation));
function withEnvironment(run){
  return async()=>{
    const saved=Object.fromEntries(Object.keys(config).map(k=>[k,process.env[k]]));
    const assign=entries=>Object.entries(entries).forEach(([k,v])=>v===undefined?delete process.env[k]:process.env[k]=v);
    assign(config);
    const state={calls:[],viewer:{id:fixture.id,email_confirmed_at:'2026-12-12T00:00:00Z'},attest:true,role:true,invalidUsers:[]};
    globalThis.__sandboxRoleRoute=state;
    try{await run(state,assign);}
    finally{delete globalThis.__sandboxRoleRoute;assign(saved);}
  };
}

test('worker role check route is unavailable in Production and rejects off-origin or client-directed inputs before auth or DB',withEnvironment(async(s,assign)=>{
  assert.equal(runtime,'nodejs');
  assign({VERCEL_ENV:'production'});
  assert.equal((await POST(req())).status,404);
  assign({VERCEL_ENV:'preview'});
  assert.equal((await POST(req({host:'https://soldkicks.com'}))).status,404);
  assert.equal((await POST(req({from:null}))).status,404);
  assert.equal((await POST(req({from:'https://soldkicks.com'}))).status,404);
  assert.equal((await POST(req({search:'?claim=other'}))).status,404);
  assert.equal((await POST(req({body:'{}'}))).status,400);
  assert.deepEqual(s.calls,[]);
}));

test('no order connection without verified operator and separate attestation',withEnvironment(async s=>{
  const actor=s.viewer;
  for(const candidate of [null,{...actor,id:fixture.order},{...actor,email_confirmed_at:null}]){
    s.viewer=candidate;
    assert.equal((await POST(req())).status,404);
  }
  assert.deepEqual(s.calls,['viewer','viewer','viewer']);
  s.viewer=actor;s.attest=false;
  assert.equal((await POST(req())).status,404);
  assert.ok(!s.calls.includes('connect'));
}));


test('attested operator can verify both exact isolated database sessions without Stripe or write calls',withEnvironment(async s=>{
  const result=await POST(req());
  assert.equal(result.status,200);
  assert.equal(result.headers.get('Cache-Control'),'no-store');
  assert.deepEqual(await result.json(),{confirm:'verified',order:'verified'});
  const details=s.calls.filter(c=>Array.isArray(c)&&c[0]==='connect-config').map(c=>c[1]);
  assert.deepEqual(details.map(c=>c.user).sort(), ['sk_sb_storefront_confirm_session','sk_sb_storefront_order_session']);
  assert.ok(details.every(c=>c.host==='db.uorfkmptxsgwdkezacyc.supabase.co'&&c.ssl.rejectUnauthorized));
  assert.equal(query(s.calls,'begin read only').length,2);
  assert.equal(query(s.calls,'session_user').length,2);
  assert.equal(query(s.calls,'run_storefront_sandbox').length,0);
  assert.equal(s.calls.filter(c=>c==='end').length,2);
}));

test('missing, reused or wrongly scoped credentials are not treated as success',withEnvironment(async (s,assign)=>{
  s.invalidUsers=['sk_sb_storefront_confirm_session'];
  assert.deepEqual(await (await POST(req())).json(),{confirm:'not_verified',order:'verified'});
  assign({SOLDKICKS_ORDINARY_STOREFRONT_ORDER_DB_PASSWORD:config.SOLDKICKS_ORDINARY_STOREFRONT_CONFIRM_DB_PASSWORD});
  s.calls=[];
  assert.deepEqual(await (await POST(req())).json(),{confirm:'not_configured',order:'not_configured'});
  assert.ok(!s.calls.includes('connect'));
}));

test('the probe never connects unless enabled on its own',withEnvironment(async (s,assign)=>{
  for (const mode of [
    {SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ROLE_PROBE:undefined},
    {SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ROLE_PROBE:'1',SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_CONFIRM:'1'},
    {SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ROLE_PROBE:'1',SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_CONFIRM:undefined,SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ORDER_WRITER:'1'},
  ]) {
    assign(mode);
    assert.equal((await POST(req())).status,404);
  }
  assert.deepEqual(s.calls,['viewer','viewer','viewer']);
}));
