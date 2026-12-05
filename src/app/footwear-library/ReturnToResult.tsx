'use client';

import {useEffect} from 'react';
import {isFootwearLibraryProductId} from '@/lib/footwear-library-filters';

// An explicit detail-page return includes the filters and the exact result anchor.
export default function ReturnToResult(){
  useEffect(()=>{
    function restore(){
      const hash=window.location.hash;
      if(!hash.startsWith('#style-')||!isFootwearLibraryProductId(hash.slice(7)))return;
      const card=document.getElementById(hash.slice(1));
      const link=card?.querySelector('a');
      if(!card||!link)return;
      card.scrollIntoView({block:'start',behavior:'instant'});
      link.focus({preventScroll:true});
    }
    const frame=window.requestAnimationFrame(restore);
    window.addEventListener('hashchange',restore);
    return ()=>{
      window.cancelAnimationFrame(frame);
      window.removeEventListener('hashchange',restore);
    };
  },[]);
  return null;
}
