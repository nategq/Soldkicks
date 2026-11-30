import Feed from '@/components/Feed';
import {configured,db,viewer} from '@/lib/server';
import {listingFields,type Listing,type Room} from '@/lib/market';
export default async function Browse(){const enabled=configured();const user=await viewer();let listings:Listing[]=[];let rooms:Room[]=[];if(enabled){const client=await db();const [items,live]=await Promise.all([client.from('sneaker_listings').select(listingFields).eq('status','active').order('created_at',{ascending:false}).limit(100),client.from('live_streams').select('*').eq('status','live').order('created_at',{ascending:false}).limit(100)]);listings=(items.data??[]) as unknown as Listing[];rooms=live.data??[];}return <Feed initial={listings} initialRooms={rooms} userId={user?.id??null} enabled={enabled} view="auctions"/>;}
