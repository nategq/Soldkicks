import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import Link from 'next/link';
import CommunityModeration from '@/components/CommunityModeration';
import {requireAdministrator} from '@/lib/administrator';
import {communityPreviewEnabled} from '@/lib/community-environment';

export const metadata:Metadata={title:'Community Moderation | SoldKicks',robots:{index:false,follow:false}};

export default async function CommunityAdministration(){
  if(!communityPreviewEnabled())notFound();
  await requireAdministrator();
  return <main className="mx-auto max-w-5xl space-y-4">
    <Link href="/admin?tab=moderation" className="button min-h-11">← Back to Moderation</Link>
    <h1>Community™ Moderation</h1>
    <CommunityModeration/>
  </main>;
}
