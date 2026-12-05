'use client';

import {useSyncExternalStore} from 'react';
import {localizedFootwear,type LocalizedFootwearItem} from '@/lib/localized-footwear';

const subscribe=(callback:()=>void)=>{
  window.addEventListener('languagechange',callback);
  return ()=>window.removeEventListener('languagechange',callback);
};
const getSnapshot=()=>navigator.languages.join(',');
const serverSnapshot=()=>'';

export default function LocalizedListingSize({item,showCategory=true}:{
  item:LocalizedFootwearItem;showCategory?:boolean;
}){
  const languages=useSyncExternalStore(subscribe,getSnapshot,serverSnapshot);
  const {label,categoryLabel,equivalents}=localizedFootwear(item,languages.split(',').filter(Boolean));
  const alternatives=[...new Set(Object.values(equivalents))].filter(value=>value!==label);
  return <span title={alternatives.length?alternatives.join(' · '):undefined}>
    {showCategory&&categoryLabel&&<>{categoryLabel} · </>}{label}
  </span>;
}
