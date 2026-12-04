'use client';
import {useEffect} from 'react';

const tabs:Record<string,string>={'#dropwatch-photo-approvals':'approvals','#account-support':'users','#users':'users','#transactions':'marketplace'};
export default function LegacyAdminAnchor(){
  useEffect(()=>{
    const url=new URL(window.location.href);
    const tab=tabs[url.hash];
    if(tab&&!url.searchParams.has('tab')){
      url.searchParams.set('tab',tab);
      window.location.replace(url.pathname+url.search+url.hash);
    }
  },[]);
  return null;
}
