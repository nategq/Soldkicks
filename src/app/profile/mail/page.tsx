import Link from 'next/link';
import {redirect} from 'next/navigation';
import {viewer} from '@/lib/server';
import MailPanel from './MailPanel';

export const metadata = {title:'SoldKicks Mail',manifest:'/mail.webmanifest',robots:{index:false,follow:false}};

export default async function SoldKicksMail() {
  const user=await viewer();
  if(!user) redirect('/login');
  return <section className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="muted text-sm">SoldKicks account</p><h1>SoldKicks Mail</h1></div>
      <div className="flex flex-wrap gap-2">
        <Link href="/profile/mail/setup" className="button border-[#F58426]!">Email Setup 📧</Link>
        <Link href="/profile?view=settings" className="button">Back to Profile &amp; Settings</Link>
      </div>
    </div>
    <MailPanel/>
  </section>;
}
