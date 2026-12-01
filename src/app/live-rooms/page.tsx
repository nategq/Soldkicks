import Feed from '@/components/Feed';
import {liveRoomFields,type Room} from '@/lib/market';
import {configured,db} from '@/lib/server';

export default async function Browse(){
  const enabled=configured();
  let rooms:Room[]=[];
  if(enabled){
    const {data}=await (await db()).from('live_streams').select(liveRoomFields)
      .eq('status','live').order('created_at',{ascending:false}).limit(100);
    rooms=data??[];
  }
  return <Feed initial={[]} initialRooms={rooms} userId={null} enabled={enabled} view="live"/>;
}
