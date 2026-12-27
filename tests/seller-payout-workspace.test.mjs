import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
function load(path,stubs={}){
  const file=readFileSync(new URL(path,import.meta.url),'utf8');
  const {outputText}=ts.transpileModule(file,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}});
  const loaded={exports:{}};
  new Function('require','exports','module',outputText)(id=>stubs[id]??(id.startsWith('react')?require(id):{__esModule:true,default:()=>null}),loaded.exports,loaded);
  return loaded.exports.default;
}
const asDefault=fn=>({__esModule:true,default:fn});
const Link=asDefault(props=>{const link={...props};delete link.prefetch;return React.createElement('a',link);});
const example={id:'e3693ea0-0000-4000-8000-10e0ab40bfd0',sneaker_title:'Jordan 1',amount_cents:2200,status:'paid'};
async function enter({user={id:'seller-1'},access='verified',onboarding=true,rows=[example],selected,evidence={grossCents:2200,originalFeeCents:154,recordedRefundCents:null},error=null}={}){
  const reads=[];
  const orders={select(fields){
    assert.equal(fields,'id,sneaker_title,amount_cents,status');return orders;
  },eq(key,value){reads.push([key,value]);return orders;},in(key,value){reads.push([key,value]);return orders;},
  order(){return orders;},limit(count){assert.equal(count,25);return {data:rows,error};}};
  const Payouts=load('../src/app/sell/SellerPayouts.tsx',{
    'next/link':Link,
    '@/lib/market':{dollars:cents=>'$'+(cents/100).toFixed(2)},
    '@/lib/orders':{paidOrderStatuses:['paid'],orderStatusLabel:()=> 'Awaiting shipment'},
    '@/lib/order-receipt-evidence':{sellerOrderBreakdown:async(...scope)=>{reads.push(scope);return evidence;}},
    '@/lib/seller-fees':{
      sellerEarningsBreakdown:({grossCents,recordedFeeCents=null,recordedRefundCents=null})=>({
        saleCents:grossCents,commissionCents:recordedFeeCents??Math.round(grossCents*0.07),
        estimatedProcessingCents:94,recordedRefundCents,
        estimatedNetProceedsCents:grossCents-(recordedFeeCents??Math.round(grossCents*0.07))-94}),
      sellerPayoutStatus:()=>({payment:'Payment successful',payout:'Payout pending — available after shipment and Stripe settlement'}),
    },
    './PayoutButton':asDefault(()=>React.createElement('button',{},'Manage Payouts')),
  });
  const Page=load('../src/app/sell/page.tsx',{
    'next/link':Link,
    'next/navigation':{redirect(path){throw new Error('redirect:'+path);}},
    '@/components/DashboardStudio':asDefault(({heading,children})=>React.createElement('section',{},heading,children)),
    '@/lib/signed-in-account':{accountIdentity:()=>({})},
    '@/lib/dashboard-studio-store':{loadDashboardStudio:async()=>({})},
    '@/lib/seller-country':{independentSellerOnboardingEnabled:()=>onboarding},
    '@/lib/seller-dashboard-access':{sellerDashboardAccess:async()=>access},
    '@/lib/server':{viewer:async()=>user,db:async()=>({from(table){assert.equal(table,'orders');return orders;}})},
    './SellerPayouts':asDefault(Payouts),
  });
  function resolvePayouts(node){
    if(node?.type===Payouts)return node;
    if(!node?.props)return null;
    return React.Children.toArray(node.props.children).map(resolvePayouts).find(Boolean)??null;
  }
  try{
    const tree=await Page({searchParams:Promise.resolve({view:'payouts',order:selected})});
    const section=resolvePayouts(tree);
    assert.ok(section);
    return {html:renderToStaticMarkup(await section.type(section.props)),reads};
  }catch(e){
    if(!e.message.startsWith('redirect:'))throw e;
    return {redirect:e.message,reads};
  }
}

test('Seller Studio payout workspace reads one authenticated seller and existing sale evidence',async()=>{
  const result=await enter({selected:example.id});
  assert.deepEqual(result.reads,[['seller_id','seller-1'],['is_official',false],['status',['paid']],['seller-1',example.id]]);
  assert.match(result.html,/Stripe is the source for pending and available balances/);
  assert.match(result.html,/Manage Payouts/);
  assert.match(result.html,/Recorded sale: Jordan 1/);
  assert.match(result.html,/SoldKicks commission \(7%\)<\/dt><dd>−\$1.54/);
  assert.match(result.html,/Estimated net proceeds/);
  assert.match(result.html,/Payment successful/);
  assert.match(result.html,/Payout pending/);
  assert.match(result.html,/Recorded buyer refund<\/dt><dd>Not confirmed/);
  assert.match(result.html,/aria-current="true"/);
});
test('guests and buyers cannot read sales; unrelated order IDs cannot reach the private evidence reader',async()=>{
  assert.deepEqual(await enter({user:null}),{redirect:'redirect:/login',reads:[]});
  assert.deepEqual(await enter({access:'buyer'}),{redirect:'redirect:/profile?view=seller',reads:[]});
  const unrelated=await enter({selected:'another-seller-order',access:'legacy'});
  assert.equal(unrelated.reads.length,3);
  assert.match(unrelated.html,/That order is not in your recent order records/);
  assert.match(unrelated.html,/Complete seller payout setup/);
  assert.doesNotMatch(unrelated.html,/Manage Payouts|another-seller-order/);
});
test('empty, failed, and unavailable live evidence are distinct and never reported as real balances',async()=>{
  const noOrders=await enter({rows:[],onboarding:false});
  assert.match(noOrders.html,/No paid order records/);
  assert.doesNotMatch(noOrders.html,/Manage Payouts|\$0\.00/);
  const failed=await enter({error:{message:'fixture database error'}});
  assert.match(failed.html,/role="alert"[^>]*>Order records are temporarily unavailable/);
  assert.doesNotMatch(failed.html,/No paid order records|fixture database error/);
  const noEvidence=await enter({selected:example.id,evidence:null});
  assert.match(noEvidence.html,/Verified live fee and refund evidence is not available/);
  assert.doesNotMatch(noEvidence.html,/\$0\.00/);
});
