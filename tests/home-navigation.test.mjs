import assert from 'node:assert/strict';
import test from 'node:test';
import {goHome,hasLocalPreviousEntry,installSiteHistory,readTrailDepth,sameDocumentSteps} from '../src/lib/home-navigation.ts';

const app='https://soldkicks.test';
const entry=(path,sameDocument=true)=>({url:app+path,sameDocument});
test('native read rewinds only contiguous same-document entries in the app',()=>{
  assert.equal(sameDocumentSteps([entry('/prior',false),entry('/'),entry('/marketplace'),entry('/releases')],3,app),2);
  assert.equal(sameDocumentSteps([{url:'https://outside.test/',sameDocument:true},entry('/marketplace'),entry('/releases')],2,app),1);
  assert.equal(sameDocumentSteps([{},entry('/marketplace'),entry('/releases')],2,app),1);
  assert.equal(sameDocumentSteps([entry('/')],0,app),0);
});

test('fallback rejects stale, malformed, and negative depth markers',()=>{
  const state=(document,depth)=>({soldKicksTrail:{document,depth}});
  assert.equal(readTrailDepth(state('old',4),'new'),0);
  assert.equal(readTrailDepth(state('new',2.5),'new'),0);
  assert.equal(readTrailDepth(state('new',-8),'new'),0);
  assert.equal(readTrailDepth(state('new',3),'new'),3);
});

test('Home pops the app trail before replacing; normal Back works afterwards on legacy Safari',()=>{
  const win=new EventTarget();
  const rows=[{state:null,url:'https://outside.test/'},{state:{__NA:true},url:app+'/marketplace'}];
  let index=1;
  let replaced=0;
  const url=()=>new URL(rows[index].url);
  Object.defineProperty(win,'location',{get:url});
  win.setTimeout=setTimeout;
  win.clearTimeout=clearTimeout;
  win.scrollTo=()=>{};
  win.history={
    get state(){return rows[index].state;},
    get length(){return rows.length;},
    pushState(state,_title,path){
      const next=new URL(path,url()).href; rows.splice(++index,Infinity,{state,url:next});
    },
    replaceState(state,_title,path){
      rows[index]={state,url:new URL(path??url(),url()).href};
    },
    go(delta){
      index+=delta;
      win.dispatchEvent(new Event('popstate'));
    },
  };
  globalThis.window=win;
  const restore=installSiteHistory();
  const nav=(path)=>win.history.pushState({__NA:true},'',path);
  const replace=(href)=>{replaced++;win.history.replaceState({__NA:true},'',href);};
  try{
    nav('/releases');
    win.history.replaceState({__NA:true,internal:'test'},'','/releases?tab=all');
    assert.equal(hasLocalPreviousEntry(),true);
    assert.equal(win.history.state.internal,'test');
    nav('/releases/live');
    goHome(replace);
    assert.equal(url().pathname,'/');
    assert.equal(index,1);
    assert.equal(replaced,1);
    assert.equal(hasLocalPreviousEntry(),false);
    assert.equal(win.history.state.__NA,true);
    goHome(replace);
    assert.equal(replaced,1);
    nav('/marketplace');
    assert.equal(hasLocalPreviousEntry(),true);
    win.history.go(-1);
    assert.equal(url().pathname,'/');
    assert.equal(rows.length,3);
    win.history.go(-1);
    assert.equal(url().origin,'https://outside.test');
  }finally{restore();delete globalThis.window;}
});
