import UpcomingShows from '@/components/UpcomingShows';
import {loadUpcomingShows} from '@/lib/scheduled-live-shows';
import Link from 'next/link';
import LiveFeed from '@/components/LiveFeed';
import {communityEnabled} from '@/lib/community-environment';
import {liveDirectoryPageSize,loadLiveFeed} from '@/lib/live-feed';
import {configured,db} from '@/lib/server';

export default async function LiveRooms(){
  const enabled=configured();
  const rooms=enabled?await loadLiveFeed(await db(),null,undefined,liveDirectoryPageSize,'host').catch(()=>null):null;
  return <div data-browse-page="live-directory" className="space-y-5">
    <header className="space-y-2">
      <h1>Live Rooms</h1>
      <p className="muted">Watch sneaker shows without an account. Sign in to chat. Verified sellers can host through Seller Studio; bidding and payments depend on the room’s status.</p>
      <div className="flex flex-wrap gap-4 text-sm">
        {communityEnabled()&&<Link className="underline" href="/community">Community Chat</Link>}
        <Link className="underline" href="/auctions">See auctions</Link>
        <Link className="underline" href="/sell/studio">Seller Studio</Link>
      </div>
    </header>
    <LiveFeed initial={rooms??{rooms:[],next:null}} enabled={enabled} initialFailed={enabled&&rooms===null} presentation="hosts-directory"/>
    <UpcomingShows {...await loadUpcomingShows().catch(()=>({shows:[],signedIn:false}))}/>
  </div>;
}
