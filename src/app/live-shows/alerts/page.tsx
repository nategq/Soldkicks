import Link from 'next/link';
import {redirect} from 'next/navigation';
import {admin,viewer} from '@/lib/server';
import type {ShowNotice} from '@/lib/scheduled-live-shows';
import ShowBookmark from '@/components/ShowBookmark';

export const metadata={title:'Live Show Alerts',robots:{index:false,follow:false}};
export const dynamic='force-dynamic';

export default async function LiveShowAlerts(){
  const signed=await viewer();
  if(!signed?.email_confirmed_at||signed.is_anonymous!==false)redirect('/login');
  const result=await admin().rpc('soldkicks_my_show_notices',{p_actor:signed.id}).abortSignal(AbortSignal.timeout(3000));
  const entries=(result.data??[]) as ShowNotice[];
  return <section className="space-y-4">
    <h1>Live show alerts</h1>
    <p className="muted">Bookmarked shows and notices when a host goes live. Email is optional and can be turned off here.</p>
    <Link className="button" href="/#upcoming-shows">Browse upcoming shows</Link>
    {result.error?<p role="status">Could not load alerts. Please try again later.</p>:!entries.length?<p>No live show alerts yet.</p>:
      <ul className="space-y-2">{entries.map(show=><li className="panel space-y-2" key={show.id}>
        <h2 className="break-words text-lg font-semibold">{show.title}</h2>
        <p className="muted text-sm">{show.started_at?(show.room_id?'This host is live now.':'The show went live and is no longer available.'):'This show is bookmarked.'}</p>
        {show.room_id&&<Link className="button primary" href={'/live/'+show.room_id}>Watch live</Link>}
        {show.bookmarked&&<ShowBookmark id={show.id} signedIn saved email={show.email} manage={Boolean(show.started_at)}/>}
      </li>)}</ul>}
  </section>;
}
