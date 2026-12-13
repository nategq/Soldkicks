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

const fixture={
  users:18,sellers:4,today:0,week:3,month:9,paid:11,gross:10000,fees:700,pending:2,failed:1,views:35,sessions:21,duration:24.7,
  trend:[{label:'2026-12-04',value:12,visitors:8},{label:'2026-12-07',value:9,visitors:4},{label:'2026-12-13',value:14,visitors:11}],
  sources:[{label:'Other',value:5},{label:'Google Search',value:30}],pages:[{label:'/marketplace',value:22}],
};
const link={__esModule:true,default:(props)=>{const fields={...props};delete fields.prefetch;return React.createElement('a',fields);}};
async function enter({user={admin:true},traffic,days,metrics=fixture,error=null}={}){
  let calls=0;
  const OwnerAnalytics=load('../src/app/admin/OwnerAnalytics.tsx',{'next/link':link});
  const Admin=load('../src/app/admin/page.tsx',{
    'next/navigation':{redirect(path){throw new Error('redirect:'+path);}},
    'next/link':link,
    '../../lib/soldkicks-admin-access.mjs':{hasSoldKicksAdminAccess:u=>u.admin},
    '@/lib/signed-in-account':{accountIdentity:()=>({})},
    './admin-fulfillment-queue':{fulfillmentView:()=>null},
    './OwnerAnalytics':{__esModule:true,default:props=>React.createElement(OwnerAnalytics,{...props,now:new Date('2026-12-13T16:30:00.000Z')})},
    './Terminal':{__esModule:true,default:()=>React.createElement('span',null,'Trading chart is still visible')},
    '@/lib/server':{viewer:async()=>user,admin:()=>({rpc(name){
      ++calls;
      assert.equal(name,'admin_metrics');
      return {data:metrics,error};
    }})},
  });
  function find(node){
    if(!node||typeof node!=='object')return null;
    if(node.type?.name==='Overview')return node;
    return React.Children.toArray(node.props?.children).map(find).find(Boolean)??null;
  }
  try{
    const view=find(await Admin({searchParams:Promise.resolve({tab:'overview',traffic,days})}));
    assert.ok(view);
    return {html:renderToStaticMarkup(await view.type(view.props)),calls};
  }catch(e){
    if(!e.message.startsWith('redirect:'))throw e;
    return {redirect:e.message,calls};
  }
}

test('Owner Overview filters actual daily traffic points and distinguishes both period boundaries',async()=>{
  const recent=await enter({days:'7'});
  assert.equal(recent.calls,1);
  assert.match(recent.html,/2026-12-07 through 2026-12-13/);
  assert.match(recent.html,/11 sessions that day/);
  assert.doesNotMatch(recent.html,/2026-12-04/);
  assert.match(recent.html,/All payment modes/i);
  assert.match(recent.html,/excludes the separate ordinary Buy Now ledger/);
  assert.match(recent.html,/href="\/admin\?tab=marketplace#transactions"/);
  const broader=await enter({days:'bad'});
  assert.match(broader.html,/2026-12-04/);
  const sources=await enter({days:'7',traffic:'sources'});
  assert.match(sources.html,/All recorded dates\. The daily window does not affect this report/);
  assert.ok(sources.html.indexOf('Google Search')<sources.html.indexOf('>Other<'));
  assert.doesNotMatch(sources.html,/sessions that day/);
  assert.match((await enter({traffic:'pages'})).html,/>\/marketplace</);
});

test('Owner Overview distinguishes no observations, malformed data, and RPC failure',async()=>{
  const empty=await enter({metrics:{...fixture,views:0,duration:0,trend:[]}});
  assert.match(empty.html,/No recorded traffic/);
  assert.match(empty.html,/No traffic observations for this window/);
  const malformed=await enter({metrics:{...fixture,trend:null,gross:null}});
  assert.match(malformed.html,/volume · Unavailable/i);
  assert.match(malformed.html,/role="alert">This traffic breakdown is temporarily unavailable/);
  assert.doesNotMatch(malformed.html,/No traffic observations/);
  const failed=await enter({metrics:null,error:{message:'backend down'}});
  assert.match(failed.html,/role="alert"[^>]*>Owner analytics data is temporarily unavailable/);
  assert.match(failed.html,/Trading chart is still visible/);
  assert.doesNotMatch(failed.html,/backend down/);
});

test('Owner authentication runs before the analytics metrics query',async()=>{
  assert.deepEqual(await enter({user:null}),{redirect:'redirect:/login',calls:0});
  assert.deepEqual(await enter({user:{admin:false}}),{redirect:'redirect:/profile',calls:0});
});
