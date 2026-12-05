'use client';

import {useCallback,useSyncExternalStore} from 'react';
import type {Listing} from '@/lib/market';

export type SavedListing = {
  id:string;
  href:string;
  title:string;
  priceCents:number;
  photoUrl?:string;
  sizeSnapshot?:Pick<Listing,'brand'|'us_size'|'size_system'|'product_category'|'apparel_size'|'footwear_sizing'|'footwear_category'>;
};

const empty:SavedListing[]=[];
const changeEvent='soldkicks:saved-items-changed';
const cached=new Map<string,{raw:string;items:SavedListing[]}>();

function safeRelative(url:string){
  return url.startsWith('/')&&!url.startsWith('//')&&![...url].some(char=>char.charCodeAt(0)<=32||char.charCodeAt(0)===92);
}

function isSavedListing(entry:unknown):entry is SavedListing {
  if(!entry||typeof entry!=='object') return false;
  const record=entry as Partial<SavedListing>;
  const size=record.sizeSnapshot;
  if(size!==undefined&&(!size||typeof size!=='object'||typeof size.brand!=='string'
    ||!Number.isFinite(size.us_size)||size.us_size<=0
    ||(size.size_system!==undefined&&!['US','EU'].includes(size.size_system))
    ||(size.footwear_sizing!=null&&!['mens','womens'].includes(size.footwear_sizing))
    ||(size.footwear_category!=null&&!['men','women','unisex','kids'].includes(size.footwear_category))
    ||(size.product_category!=null&&!['sneakers','streetwear'].includes(size.product_category))
    ||(size.apparel_size!=null&&typeof size.apparel_size!=='string')))return false;
  return typeof record.id==='string'&&typeof record.href==='string'&&safeRelative(record.href)&&
    typeof record.title==='string'&&Number.isSafeInteger(record.priceCents)&&Number(record.priceCents)>=0&&
    (record.photoUrl===undefined||(typeof record.photoUrl==='string'&&
      (record.photoUrl.startsWith('https://')||safeRelative(record.photoUrl))));
}

function read(key:string|null):SavedListing[]{
  if(!key||typeof window==='undefined') return empty;
  try{
    const raw=window.localStorage.getItem(key);
    if(!raw){cached.delete(key);return empty;}
    const previous=cached.get(key);
    if(previous?.raw===raw) return previous.items;
    const value:unknown=JSON.parse(raw);
    const items=Array.isArray(value)?value.filter(isSavedListing):empty;
    cached.set(key,{raw,items});
    return items;
  }catch{
    return empty;
  }
}

function serverSnapshot(){return empty;}

export function useSavedItems(userId:string|null){
  const key=userId?'soldkicks:saved-items:v1:'+userId:null;
  const subscribe=useCallback((notify:()=>void)=>{
    if(!key) return ()=>{};
    const onStorage=(event:StorageEvent)=>{if(event.key===key||event.key===null) notify();};
    window.addEventListener('storage',onStorage);
    window.addEventListener(changeEvent,notify);
    return ()=>{
      window.removeEventListener('storage',onStorage);
      window.removeEventListener(changeEvent,notify);
    };
  },[key]);
  const snapshot=useCallback(()=>read(key),[key]);
  const saved=useSyncExternalStore(subscribe,snapshot,serverSnapshot);

  const update=(items:SavedListing[])=>{
    if(!key) return false;
    try{
      window.localStorage.setItem(key,JSON.stringify(items));
      window.dispatchEvent(new Event(changeEvent));
      return true;
    }catch{
      return false;
    }
  };
  return {
    saved,
    toggle(entry:SavedListing){
      const current=read(key);
      if(current.some(item=>item.id===entry.id)) return update(current.filter(item=>item.id!==entry.id));
      const photoUrl=entry.photoUrl;
      const normalized={...entry,photoUrl:photoUrl&&(photoUrl.startsWith('https://')||safeRelative(photoUrl))?photoUrl:undefined};
      return isSavedListing(normalized)&&update([normalized,...current]);
    },
    remove(id:string){return update(read(key).filter(item=>item.id!==id));},
  };
}
