import type {Metadata} from 'next';
import {notFound,redirect} from 'next/navigation';
import Link from 'next/link';
import Community from '@/components/Community';
import {communityPreviewEnabled} from '@/lib/community-environment';
import {viewer} from '@/lib/server';

export const metadata:Metadata={title:'SoldKicks Community™ Live Chat',robots:{index:false,follow:false}};

export default async function CommunityPage(){
  if(!communityPreviewEnabled())notFound();
  if(!await viewer())redirect('/login');
  return <main className="mx-auto max-w-3xl space-y-4">
    <Link href="/" className="button min-h-11">← Home</Link>
    <Community/>
  </main>;
}
