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

const fixtures=[
  {id:'risk',kind:'failed_signin_threshold',username:'needs-help',occurred_at:'2026-12-13T14:32:00.000Z',attempts:3},
  {id:'reset',kind:'password_reset_completed',username:null,occurred_at:'2026-12-13T13:54:00.000Z',attempts:null},
  {id:'unknown',kind:'unknown',username:'ignored-event',occurred_at:'2026-12-13T13:54:00.000Z',attempts:0},
];
async function enter({user={admin:true},filter,error=false,rows=fixtures}={}){
  let calls=0;
  const Admin=load('../src/app/admin/page.tsx',{
    'next/navigation':{redirect(path){throw new Error('redirect:'+path);}},
    '../../lib/soldkicks-admin-access.mjs':{hasSoldKicksAdminAccess:u=>u.admin},
    '@/lib/signed-in-account':{accountIdentity:()=>({})},
    './admin-fulfillment-queue':{fulfillmentView:()=>null},
    './AccountSupportPanel':{__esModule:true,default:load('../src/app/admin/AccountSupportPanel.tsx',{'next/link':{__esModule:true,default:(props)=>{const link={...props};delete link.prefetch;return React.createElement('a',link);}}})},
    '@/lib/support-mailbox':{routedSupportInbox:'https://example.com/test-mailbox'},
    '@/lib/server':{viewer:async()=>user,admin:()=>({
      rpc(name){
        ++calls;
        assert.equal(name,'soldkicks_account_support_feed');
        return {select(columns){
          assert.equal(columns,'id,kind,username,occurred_at,attempts');
          return {data:error?null:rows,error:error?'fixture failure':null};
        }};
      },
    })},
  });
  function find(node){
    if(!node||typeof node!=='object')return null;
    if(node.type?.name==='CustomerSupport')return node;
    return React.Children.toArray(node.props?.children).map(find).find(Boolean)??null;
  }
  try{
    const tree=await Admin({searchParams:Promise.resolve({tab:'support',supportFilter:filter})});
    const workspace=find(tree);
    assert.ok(workspace);
    return {html:renderToStaticMarkup(await workspace.type(workspace.props)),calls};
  }catch(e){
    if(!e.message.startsWith('redirect:'))throw e;
    return {redirect:e.message,calls};
  }
}

test('owner support workspace displays authorized activity and actually filters the queue',async()=>{
  const {html,calls}=await enter({filter:'failed_signin_threshold'});
  assert.equal(calls,1);
  assert.match(html,/Repeated sign-in failures · @needs-help/);
  assert.match(html,/3 failed attempts in this group/);
  assert.match(html,/datetime="2026-12-13T14:32:00.000Z"/i);
  assert.match(html,/aria-current="page"[^>]*>Sign-in alerts \(1\)/);
  assert.doesNotMatch(html,/Password reset completed|ignored-event/);
  assert.match(html,/rel="noopener noreferrer"/);
  assert.match(html,/tab=marketplace#transactions/);
  const reset=await enter({filter:'password_reset_completed'});
  assert.match(reset.html,/Password reset completed/);
  assert.doesNotMatch(reset.html,/@needs-help/);
});
test('owner guard runs before any access feed read; empty and unavailable are distinct',async()=>{
  assert.deepEqual(await enter({user:null}),{redirect:'redirect:/login',calls:0});
  assert.deepEqual(await enter({user:{admin:false}}),{redirect:'redirect:/profile',calls:0});
  assert.match((await enter({rows:[]})).html,/No account support activity matches/);
  const failed=await enter({error:true});
  assert.match(failed.html,/role="alert"[^>]*>Account support activity is temporarily unavailable/);
  assert.doesNotMatch(failed.html,/No account support activity matches/);
});
