import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const require=createRequire(new URL('../package.json',import.meta.url));
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const origin='https://sandbox.example';
const orderId='10821e4b-fcaa-47b0-b159-6d07fbfcce57';
const key='synthetic-fixture-token-not-a-real-key';
const boundTag='skord_fixture_exact_existing_tag';
const paid={id:orderId,livemode:false,state:'paid',hold_reason:null,shipping:{fixture:true},
  seller_tracking_submitted_at:'2026-12-16T00:00:00Z',seller_tracking_number:'1ZSELLER',seller_tracking_carrier:'UPS',
  registered_at:null,pickup_at:null,tracking_tag:null,tracking_number:null,carrier_code:null};

test('synthetic provider timeout keeps the exact bound pair visible until signed pickup, without leaking addresses or tags',async()=>{
  const rows=[paid,{...paid,id:'held',hold_reason:'fixture-hold'},{...paid,id:'refunded',state:'refunded'},
    {...paid,id:'other-mode',livemode:true},{...paid,id:'no-address',shipping:null}];
  let queried=0;
  const db={from(table){
    queried++;assert.equal(table,'ordinary_buy_now_orders');
    let results=rows,columns=[];
    const q={select(s){columns=s.split(',');return q;},eq(k,v){results=results.filter(r=>r[k]===v);return q;},
      is(k,v){return q.eq(k,v);},not(k,op,v){assert.equal(op,'is');results=results.filter(r=>r[k]!==v);return q;},
      order(){return q;},limit(n){return Promise.resolve({data:results.slice(0,n).map(r=>Object.fromEntries(columns.map(k=>[k,r[k]]))),error:null});}};
    return q;
  }};
  const mocks={
    '@/lib/server':{admin:()=>db,RequestError:class extends Error{}},
    '@/lib/ordinary-buy-now-runtime':{ordinaryConfig:()=>({origin,livemode:false})},
    '@/lib/marketplace-preview-carrier':{},
    '@/lib/ordinary-shipment-submission':{sellerTrackingEnabled:()=>true},
  };
  const source=read('src/app/api/ordinary-buy-now/register-shipment/route.ts');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};
  vm.runInNewContext(compiled,{exports,require:n=>mocks[n]??require(n),Request,Response,URL,process:{env:{ORDINARY_BUY_NOW_SHIPMENT_REGISTRAR_TOKEN:key}}});
  const call=(url=origin,token=key)=>exports.GET(new Request(url+'/api/ordinary-buy-now/register-shipment',{headers:{authorization:'Bearer '+token}}));
  assert.equal((await call('https://wrong.example')).status,404);
  assert.equal((await call(origin,'fixture-incorrect-token')).status,401);
  assert.equal(queried,0);
  assert.deepEqual((await (await call()).json()).pending,[{
    id:orderId,seller_tracking_number:'1ZSELLER',seller_tracking_carrier:'UPS',seller_tracking_submitted_at:'2026-12-16T00:00:00Z',
  }]);
  Object.assign(paid,{tracking_tag:boundTag,tracking_number:'1ZVERIFIED',carrier_code:100001,registered_at:'2026-12-16T01:00:00Z'});
  // Simulate loss of the provider registration response after binding, without contacting it.
  const after=await call();
  assert.equal(after.headers.get('Cache-Control'),'private, no-store');
  assert.deepEqual(await after.json(),{pending:[],reconciliation:[
    {id:orderId,tracking_number:'1ZVERIFIED',carrier_code:100001,registered_at:'2026-12-16T01:00:00Z'},
  ]});
  paid.pickup_at='2026-12-16T02:00:00Z';
  assert.deepEqual(await (await call()).json(),{pending:[],reconciliation:[]});
});
