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

const ID='abc12345-6789-4ace-8111-aabbccddeeff';
const ROW={id:'audit-fixture',action:'hide_listing',reason:'Marketplace safety review',listing_id:ID,room_id:null,target_user_id:ID,created_at:'2026-12-13T16:00:00Z'};
async function enter({user={admin:true},target,id,error=false,data=[ROW]}={}){
  const calls=[];
  const query={
    select(value){calls.push(['select',value]);return this;},
    eq(...args){calls.push(['eq',...args]);return this;},
    not(...args){calls.push(['not',...args]);return this;},
    order(...args){calls.push(['order',...args]);return this;},
    limit(n){calls.push(['limit',n]);return {data:error?null:data,error};},
  };
  const server={viewer:async()=>user,admin:()=>({from(name){calls.push(['from',name]);return query;}})};
  const link={__esModule:true,default:props=>React.createElement('a',props)};
  const ModerationHistory=load('../src/app/admin/ModerationHistory.tsx',{'next/link':link,'@/lib/server':server});
  const Admin=load('../src/app/admin/page.tsx',{
    'next/navigation':{redirect(path){throw new Error('redirect:'+path);}},
    '../../lib/soldkicks-admin-access.mjs':{hasSoldKicksAdminAccess:u=>u.admin},
    '@/lib/signed-in-account':{accountIdentity:()=>({})},
    './admin-fulfillment-queue':{fulfillmentView:()=>null},
    './ModerationHistory':{__esModule:true,default:ModerationHistory},
    '@/lib/community-environment':{communityEnabled:()=>true},
    '@/lib/server':server,
  });
  function find(node){
    if(!node||typeof node!=='object')return null;
    if(node.type===ModerationHistory)return node;
    return React.Children.toArray(node.props?.children).map(find).find(Boolean)??null;
  }
  try{
    const tree=await Admin({searchParams:Promise.resolve({tab:'moderation',auditTarget:target,auditId:id})});
    const workspace=find(tree);
    assert.ok(workspace);
    return {html:renderToStaticMarkup(await workspace.type(workspace.props)),calls};
  }catch(e){
    if(!e.message.startsWith('redirect:'))throw e;
    return {redirect:e.message,calls};
  }
}
test('actual owner moderation tab filters by a validated target before the database limit',async()=>{
  const {html,calls}=await enter({target:'member',id:ID.toUpperCase()});
  assert.deepEqual(calls.map(c=>c[0]),['from','select','eq','order','order','limit']);
  assert.deepEqual(calls[2],['eq','target_user_id',ID]);
  assert.deepEqual(calls.at(-1),['limit',30]);
  assert.match(html,/Marketplace safety review/);
  assert.match(html,/auditTarget=listing[^"]*auditId=/);
  assert.match(html,/Clear ID filter/);
});
test('owner history supports an independent category filter without exposing extra audit fields',async()=>{
  const {calls,html}=await enter({target:'room'});
  assert.deepEqual(calls[2],['not','room_id','is',null]);
  assert.doesNotMatch(calls[1][1],/actor_id|detail/);
  assert.match(html,/aria-current="page"[^>]*>Live room/);
  const invalid=await enter({target:['room','member'],id:'unvalidated'});
  assert.ok(!invalid.calls.some(c=>['not','eq'].includes(c[0])));
  assert.match(invalid.html,/Invalid audit filter ignored/);
});
test('non-owner cannot read moderation history; empty and failed reads are distinct',async()=>{
  assert.deepEqual(await enter({user:null}),{redirect:'redirect:/login',calls:[]});
  assert.deepEqual(await enter({user:{admin:false}}),{redirect:'redirect:/profile',calls:[]});
  assert.match((await enter({data:[]})).html,/No moderation actions match/);
  assert.match((await enter({error:true})).html,/role="alert"[^>]*>Moderation history is temporarily unavailable/);
});
