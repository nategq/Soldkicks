import LiveFeed from '@/components/LiveFeed';
import {loadLiveFeed} from '@/lib/live-feed';
import {configured,db} from '@/lib/server';

export default async function LiveRooms(){
  const enabled=configured();
  const rooms=enabled?await loadLiveFeed(await db()).catch(()=>null):null;
  return <>
    {rooms===null&&<p role="alert">Live rooms are temporarily unavailable.</p>}
    <LiveFeed initial={rooms??{rooms:[],next:null}} enabled={enabled}/>
  </>;
}
