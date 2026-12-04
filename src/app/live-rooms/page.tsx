import LiveFeed from '@/components/LiveFeed';
import {liveDirectoryPageSize,loadLiveFeed} from '@/lib/live-feed';
import {configured,db} from '@/lib/server';

export default async function LiveRooms(){
  const enabled=configured();
  const rooms=enabled?await loadLiveFeed(await db(),null,undefined,liveDirectoryPageSize,'host').catch(()=>null):null;
  return <div data-browse-page="live-directory" className="space-y-5">
    <h1>Live Rooms</h1>
    <LiveFeed initial={rooms??{rooms:[],next:null}} enabled={enabled} initialFailed={enabled&&rooms===null} presentation="hosts-directory"/>
  </div>;
}
