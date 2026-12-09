import Link from 'next/link';
import type {UpcomingShow} from '@/lib/scheduled-live-shows';
import ShowBookmark from './ShowBookmark';

const time=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'America/New_York'});

export default function UpcomingShows({shows,signedIn,anchor=false}:{shows:UpcomingShow[];signedIn:boolean;anchor?:boolean}){
  if(!shows.length)return <p id={anchor?'upcoming-shows':undefined} className="muted scroll-mt-28 text-xs">No scheduled live shows yet. <Link href="/auctions" className="underline">See timed auctions.</Link></p>;
  return <section id={anchor?'upcoming-shows':undefined} aria-label="Upcoming live shows" className="space-y-3 scroll-mt-28">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">Upcoming shows</h2>
      {signedIn&&<Link className="text-sm underline" href="/live-shows/alerts">My show alerts</Link>}</div>
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {shows.map(show=><li key={show.id} className="panel min-w-0 space-y-2">
        <h3 className="break-words font-semibold">{show.title}</h3>
        <p className="muted text-sm">{show.seller_name} · <time dateTime={show.scheduled_at}>{time.format(new Date(show.scheduled_at))} ET</time></p>
        <ShowBookmark id={show.id} signedIn={signedIn} saved={show.bookmarked} email={show.email}/>
      </li>)}
    </ul>
  </section>;
}
