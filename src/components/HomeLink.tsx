'use client';

import Link from 'next/link';
import {useRouter} from 'next/navigation';
import type {ReactNode} from 'react';
import {goHome} from '@/lib/home-navigation';

export default function HomeLink({children,className}:{children:ReactNode;className?:string}){
  const router=useRouter();
  return <Link href="/" replace className={className} onNavigate={event=>{
    event.preventDefault();
    goHome(href=>router.replace(href));
  }}>{children}</Link>;
}
