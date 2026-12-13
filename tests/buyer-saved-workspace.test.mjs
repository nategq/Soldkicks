import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createRequire} from 'node:module';
import ts from 'typescript';

const require=createRequire(import.meta.url);
const asDefault=fn=>({__esModule:true,default:fn});
function load(file,stubs={}){
  const input=readFileSync(new URL(file,import.meta.url),'utf8');
  const {outputText}=ts.transpileModule(input,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}});
  const loaded={exports:{}};
  new Function('require','exports','module',outputText)(id=>stubs[id]??(id.startsWith('react')?require(id):asDefault(()=>null)),loaded.exports,loaded);
  return loaded.exports;
}
const savedView=load('../src/app/profile/saved-view.ts');
const pair={id:'1',href:'/listing/1',title:'Jordan 1 Blue',priceCents:14000};
const other={id:'2',href:'/listing/2',title:'Nike Dunk',priceCents:9500};
const Link=asDefault(({children,...p})=>React.createElement('a',p,children));

test('saved listing search and historical price ordering do not mutate the collection',()=>{
  const entries=Object.freeze([pair,other]);
  assert.deepEqual(savedView.savedListingView(entries,' blue JORDAN ','recent'),[pair]);
  assert.deepEqual(savedView.savedListingView(entries,'','price-low'),[other,pair]);
  assert.deepEqual(savedView.savedListingView(entries,'missing','price-high'),[]);
  assert.deepEqual(entries,[pair,other]);
});

test('the shipped profile renders the authenticated saved workspace and blocks guests',async()=>{
  const makeSaved=() => load('../src/app/profile/SavedItems.tsx',{
    'next/link':Link,'./saved-view':savedView,'./saved-store':{useSavedItems(id){
      assert.equal(id,'buyer-a');
      return {saved:[pair,other]};
    }},'@/lib/market':{dollars:(amount)=>'$'+amount/100}
  }).default;
  for(const user of [null,{id:'buyer-a',email:'fixture@example.test'}]){
    const Saved=makeSaved();
    const db={rpc(){return {data:null,maybeSingle:async()=>({data:null})};}};
    const {default:Profile}=load('../src/app/profile/page.tsx',{
      'next/link':Link,'next/navigation':{redirect(path){throw new Error('redirect:'+path);}},
      './SavedItems':asDefault(Saved),'@/lib/server':{viewer:async()=>user,db:async()=>db},
      '@/lib/buyer-dashboard-rollout':{buyerDashboardPreview:()=>false},
      '@/lib/dropwatch-alerts':{loadDropWatchAlerts:async()=>({alerts:[]})},
      '@/lib/account-email-links':{accountEmailLinks:()=>[]},
      '@/lib/seller-entry.mjs':{sellerEntry:()=>({href:'/sell',label:'Sell'})},
      '@/lib/community-environment':{communityEnabled:()=>false},
      '@/lib/footwear-library-rollout':{footwearLibraryEnabled:()=>false},
      '@/lib/seller-setup-entry':{canShowPrivateSellerSetup:async()=>false},
      '@/lib/soldkicks-open-seller-onboarding-entry':{canShowOpenSellerSetup:async()=>false},
      '@/lib/dashboard-studio-store':{loadDashboardStudio:async()=>({})},
      '@/lib/moderation-notice-policy':{restrictionScopes:[]},
      '@/lib/signed-in-account':{accountIdentity:()=>({})},
      './BuyerDashboardSurface':asDefault(p=>p.children),
      '@/components/DashboardStudio':asDefault(p=>p.children),
    });
    if(!user){await assert.rejects(()=>Profile({searchParams:Promise.resolve({view:'saved'})}),{message:'redirect:/login'});continue;}
    const page=await Profile({searchParams:Promise.resolve({view:'saved'})});
    const html=renderToStaticMarkup(page);
    assert.match(html,/Search saved listings/);
    assert.match(html,/Sort saved listings/);
    assert.match(html,/2 of 2 saved listings/);
    assert.match(html,/Jordan 1 Blue/);
    assert.match(html,/do not sync across devices/);
  }
});

test('the rendered remove and undo controls preserve account ownership and cross-tab additions',()=>{
  const map=new Map();
  global.window={localStorage:{getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value)},dispatchEvent(){}};
  try{
    const store=load('../src/app/profile/saved-store.ts',{
      react:{useCallback:fn=>fn,useSyncExternalStore:(_subscribe,snapshot)=>snapshot()},
    });
    assert.equal(store.useSavedItems('buyer-a').toggle(pair),true);
    assert.equal(store.useSavedItems('buyer-b').toggle(other),true);
    let cursor=0;
    const state=[];
    const Saved=load('../src/app/profile/SavedItems.tsx',{
      react:{useState(initial){
        const idx=cursor++;
        return [state[idx]??initial,next=>{state[idx]=next;}];
      }},'next/link':Link,'./saved-store':store,'./saved-view':savedView,'@/lib/market':{dollars:()=>'$140'},
    }).default;
    const nodes=(e)=>React.isValidElement(e)?[e,...React.Children.toArray(e.props.children).flatMap(nodes)]:[];
    const render=id=>{cursor=0;return nodes(Saved({userId:id}));};
    render('buyer-a').find(node=>node.props['aria-label']==='Remove Jordan 1 Blue from saved items').props.onClick();
    assert.equal(store.useSavedItems('buyer-a').saved.length,0);
    assert.equal(render('buyer-b').find(node=>node.props.children==='Undo last removal'),undefined);
    const added={...pair,id:'3',title:'New Batman colorway'};
    assert.equal(store.useSavedItems('buyer-a').toggle(added),true);
    render('buyer-a').find(node=>node.props.children==='Undo last removal').props.onClick();
    assert.deepEqual(store.useSavedItems('buyer-a').saved,[pair,added]);
    assert.deepEqual(store.useSavedItems('buyer-b').saved,[other]);
  } finally {delete global.window;}
});
