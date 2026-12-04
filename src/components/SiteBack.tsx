'use client';

import Link from 'next/link';
import {usePathname,useRouter} from 'next/navigation';
import {useEffect} from 'react';
import {hasLocalPreviousEntry,installSiteHistory,localDestination} from '@/lib/home-navigation';

function referringPage(){
  const referrer=localDestination(document.referrer);
  return referrer && referrer.pathname!==window.location.pathname ? referrer : null;
}

function fallbackFor(path:string){
  if(path.startsWith('/live/'))return '/live-rooms';
  if(path.startsWith('/releases/'))return '/releases';
  if(path.startsWith('/admin/'))return '/admin';
  if(path.startsWith('/profile/mail/'))return '/profile/mail';
  if(path.startsWith('/profile/')||path.startsWith('/orders/'))return '/profile';
  if(path.startsWith('/sell/'))return '/sell';
  if(path.startsWith('/sellers/'))return '/marketplace';
  if(path.startsWith('/members/'))return '/members';
  return '/';
}

export default function SiteBack(){
  const pathname=usePathname();
  const router=useRouter();
  useEffect(()=>installSiteHistory(),[]);

  if(!pathname||pathname==='/')return null;
  const fallback=fallbackFor(pathname);

  return <div className="site-back-bar border-b border-zinc-800 bg-zinc-950">
    <nav className="shell flex h-11 items-center" aria-label="Back navigation">
      <Link href={fallback} replace className="inline-flex min-h-11 items-center gap-1.5 pr-4 text-sm font-semibold hover:underline"
        onNavigate={event=>{
          if(hasLocalPreviousEntry()){
            event.preventDefault();
            router.back();
          }else{
            const referrer=referringPage();
            if(referrer){
              event.preventDefault();
              router.replace(referrer.pathname+referrer.search+referrer.hash);
            }
          }
        }}>
        <span aria-hidden="true">←</span> Back
      </Link>
    </nav>
  </div>;
}
