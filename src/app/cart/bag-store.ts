'use client';
import {useSyncExternalStore} from 'react';
import {bagStorageKey,readBag,type BagEntry} from '@/lib/shopping-bag';
const eventName='soldkicks-bag-updated';
const empty:BagEntry[]=[];
let lastRaw:string|null|undefined;
let lastEntries:BagEntry[]=empty;
export function getBag(){
  let raw:string|null;
  try{raw=window.localStorage.getItem(bagStorageKey);}catch{return empty;}
  if(raw!==lastRaw){lastRaw=raw;lastEntries=readBag(raw);}
  return lastEntries;
}
function subscribe(update:()=>void){
  window.addEventListener(eventName,update);
  window.addEventListener('storage',update);
  return ()=>{window.removeEventListener(eventName,update);window.removeEventListener('storage',update);};
}
export const useBag=()=>useSyncExternalStore(subscribe,getBag,()=>empty);
export function saveBag(entries:BagEntry[]){
  try{window.localStorage.setItem(bagStorageKey,JSON.stringify(entries));}
  catch{return false;}
  window.dispatchEvent(new Event(eventName));
  return true;
}
