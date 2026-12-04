import type {Metadata} from 'next';
import {redirect} from 'next/navigation';
import {viewer} from '@/lib/server';
import MailSetupPanel from './MailSetupPanel';

export const metadata:Metadata={title:'Email Setup',robots:{index:false,follow:false}};

export default async function MailSetup(){
  const user=await viewer();
  if(!user)redirect('/login');
  return <section className="mx-auto max-w-3xl space-y-4">
    <div><p className="muted text-sm">SoldKicks account</p><h1>Email Setup 📧</h1></div>
    <MailSetupPanel/>
  </section>;
}
