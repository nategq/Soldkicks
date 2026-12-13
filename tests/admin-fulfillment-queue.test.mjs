import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {fulfillmentCounts,fulfillmentView,matchesFulfillmentView} from '../src/app/admin/admin-fulfillment-queue.ts';

const order=(status,payment_livemode,is_dropship,hasShippingAddress)=>({status,payment_livemode,is_dropship,hasShippingAddress});
test('live fulfillment includes only actionable live orders and fails closed on unknown mode',()=>{
  const rows=[order('paid',true,false,false), order('awaiting_shipment',true,true,true),
    order('awaiting_shipment',false,true,true), order('paid',null,true,true),
    order('paid',true,true,false),order('shipped',true,true,true),order('pending',true,false,false)];
  assert.deepEqual(fulfillmentCounts(rows),{'waiting':3,'missing-address':2,'supplier-ready':1});
  assert.deepEqual(rows.filter(row=>matchesFulfillmentView(row,'supplier-ready')), [rows[1]]);
  assert.deepEqual(rows.filter(row=>matchesFulfillmentView(row,'missing-address')), [rows[0],rows[4]]);
});
test('empty and invalid filters are explicit',()=>{
  assert.deepEqual(fulfillmentCounts([]),{'waiting':0,'missing-address':0,'supplier-ready':0});
  assert.equal(fulfillmentView('supplier-ready'),'supplier-ready');
  for(const v of [null,undefined,'unknown',['supplier-ready']])assert.equal(fulfillmentView(v),null);
});
test('the queue reuses admin-authorized rows and preserves existing actions',()=>{
  const source=readFileSync(new URL('../src/app/admin/page.tsx',import.meta.url),'utf8');
  assert.match(source,/if\(!hasSoldKicksAdminAccess\(user\)\)redirect\('\/profile'\)/);
  assert.match(source,/if\(orders.error\|\|!orders.data\)return <section[\s\S]+?Orders are temporarily unavailable/);
  assert.match(source,/order\('created_at',\{ascending:false\}\).limit\(100\)/);
  assert.match(source,/matchesFulfillmentView\(o,selectedFulfillment\)/);
  assert.match(source,/name="fulfillment" value=\{selectedFulfillment\}/);
  assert.match(source,/<DropshipFulfillmentForm orderId=\{o.id\} source="admin"\/>/);
});

test('the actual admin workspace filters live records and does not display zero on a failed read',async()=>{
  const {createRequire}=await import('node:module');
  const require=createRequire(import.meta.url);
  const React=require('react');
  const {renderToStaticMarkup}=require('react-dom/server');
  const ts=require('typescript');
  const fixture=({fixtures,orderError=false,detailsError=false,user={id:'owner',admin:true}})=>{
    const src=readFileSync(new URL('../src/app/admin/page.tsx',import.meta.url),'utf8');
    const {outputText}=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}});
    const shipping={address:{line1:'Placeholder for rendered fixture',country:'US'}};
    const orderData=fixtures.map(([id,live,hasAddress])=>({id,status:'awaiting_shipment',amount_cents:500,payment_livemode:live,is_dropship:true,shipping:hasAddress?shipping:null,listing_id:id}));
    const mk=(data,error)=>({data,error:error?'fixture failure':null});
    const admin=()=>({rpc:async()=>mk({fees:0},false),from(table){
      const result=table==='orders'?mk(orderData,orderError):table==='sneaker_listings'
        ?mk(fixtures.map(([id])=>({id,model_name:id})),detailsError):mk([],false);
      const query={select:()=>query,order:()=>query,limit:async()=>result};
      return query;
    }});
    const components={__esModule:true,default:()=>null};
    const stubs={
      'next/link':{__esModule:true,default:({children,...props})=>{delete props.prefetch;return React.createElement('a',props,children);}},
      'next/navigation':{redirect(path){throw new Error('redirect:'+path);}},
      '@/lib/server':{admin,viewer:async()=>user,stripeForMode(){throw new Error('unexpected Stripe client');}},
      '../../lib/soldkicks-admin-access.mjs':{hasSoldKicksAdminAccess:user=>user.admin===true},
      '@/lib/signed-in-account':{accountIdentity:()=>({})},
      '@/lib/footwear-library-rollout':{footwearLibraryEnabled:()=>false},
      '@/lib/supplier-orders':{loadSupplierOrders:async()=>new Map()},
      '@/components/OrderAddress':{...components,hasShippingAddress:row=>Boolean(row?.address?.line1&&row.address.country)},
      '@/components/DropshipFulfillmentForm':{...components,SupplierOrderSummary:()=>null},
      './admin-fulfillment-queue':{fulfillmentCounts,fulfillmentView,matchesFulfillmentView,
        fulfillmentLabels:{waiting:'Awaiting shipment','missing-address':'Missing shipping details','supplier-ready':'Supplier orders with an address'},
        fulfillmentViews:['waiting','missing-address','supplier-ready']},
    };
    const loaded={exports:{}};
    new Function('require','exports','module',outputText)(id=>stubs[id]??(id.startsWith('react')?require(id):components),loaded.exports,loaded);
    return loaded.exports.default;
  };
  async function render(admin,fulfillment){
    const tree=await admin({searchParams:Promise.resolve({tab:'marketplace',fulfillment})});
    const find=node=>{
      if(!node||typeof node!=='object')return null;
      if(node.type?.name==='MarketplaceOrders')return node;
      const children=React.Children.toArray(node.props?.children);
      return children.map(find).find(Boolean)??null;
    };
    const entry=find(tree);
    assert.ok(entry);
    return renderToStaticMarkup(await entry.type(entry.props));
  }
  const fixtures=[['LIVE-READY',true,true],['LIVE-MISSING',true,false],['TEST-READY',false,true]];
  const ready=await render(fixture({fixtures}),'supplier-ready');
  assert.match(ready,/LIVE-READY/);
  assert.doesNotMatch(ready,/LIVE-MISSING|TEST-READY/);
  assert.match(ready,/aria-current="page"[^>]*><span>Supplier orders with an address<\/span><strong>1<\/strong>/);
  assert.match(ready,/name="fulfillment" value="supplier-ready"/);
  const empty=await render(fixture({fixtures:[]}));
  assert.match(empty,/No live orders awaiting shipment/);
  assert.match(empty,/No transactions match/);
  const failed=await render(fixture({fixtures,orderError:true}));
  assert.match(failed,/Orders are temporarily unavailable/);
  assert.doesNotMatch(failed,/No live orders awaiting shipment/);
  const partial=await render(fixture({fixtures,detailsError:true}));
  assert.match(partial,/Awaiting shipment<\/span><strong>2<\/strong>/);
  assert.match(partial,/Transaction details are temporarily unavailable/);
  await assert.rejects(render(fixture({fixtures,user:{id:'non-admin',admin:false}})),/redirect:\/profile/);
  await assert.rejects(render(fixture({fixtures,user:null})),/redirect:\/login/);
});
