import Link from 'next/link';
import {validEmailLink} from '@/lib/dropwatch-email';

export const metadata={title:'Release email alerts',robots:{index:false,follow:false},referrer:'no-referrer'};
export const dynamic='force-dynamic';
export default async function DropWatchEmailAction({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const params=await searchParams;
  const field=(key:string)=>typeof params[key]==='string'?params[key] as string:'';
  const mode=field('mode'),id=field('id'),token=field('token'),result=field('result');
  const confirm=mode==='confirm';
  const valid=validEmailLink(mode,id,token);
  return <main className="mx-auto max-w-lg space-y-4">
    <h1 className="text-3xl">DropWatch email alerts</h1>
    {result==='confirmed'?<p>Your release reminders are confirmed.</p>:
      result==='unsubscribed'?<p>You’re unsubscribed from emails for this release.</p>:
      result==='error'?<p>That request couldn’t be completed. Try the link again.</p>:
      valid?<form action="/api/dropwatch/email-link" method="post" className="panel space-y-3">
        <input type="hidden" name="mode" value={mode}/><input type="hidden" name="id" value={id}/>
        <input type="hidden" name="token" value={token}/>
        <p>{confirm?'Confirm up to three email reminders for this release.':'Stop receiving email reminders for this release.'}</p>
        <button className="primary">{confirm?'Confirm email alerts':'Unsubscribe'}</button>
      </form>:<p>This link is invalid or has expired. You can request a new link on the release page.</p>}
    <Link href="/releases">Back to DropWatch</Link>
  </main>;
}
