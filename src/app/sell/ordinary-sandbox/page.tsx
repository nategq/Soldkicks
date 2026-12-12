import {notFound} from 'next/navigation';
import {viewer} from '@/lib/server';
import {ordinarySandboxHostedAvailable} from '@/lib/ordinary-seller-sandbox-hosted.mjs';
import {canShowOrdinarySandboxSetup} from '@/lib/ordinary-seller-sandbox-entry';
import OrdinarySellerSandboxSetup from './setup';

export const dynamic='force-dynamic';
export const metadata={title:'Fixed-price seller setup · Sandbox',robots:{index:false,follow:false}};

export default async function OrdinarySellerSandboxPage({searchParams}:{searchParams:Promise<{stripe?:string}>}){
  if(!ordinarySandboxHostedAvailable()||!canShowOrdinarySandboxSetup(await viewer()))notFound();
  return <OrdinarySellerSandboxSetup returned={(await searchParams).stripe==='returned'}/>;
}
