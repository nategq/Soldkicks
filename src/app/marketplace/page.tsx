import Feed from '@/components/Feed';
import {configured,db,viewer} from '@/lib/server';
import {listingFields,type Listing} from '@/lib/market';
export default async function Browse({searchParams}:{searchParams:Promise<{listing?:string}>}){const {listing}=await searchParams;const enabled=configured();const user=await viewer();let listings:Listing[]=[];if(enabled){const client=await db();const items=await client.from('sneaker_listings').select(listingFields).eq('status','active').neq('listing_type','live_auction').order('created_at',{ascending:false}).limit(100);listings=(items.data??[]) as unknown as Listing[];}return <Feed initial={listings} userId={user?.id??null} enabled={enabled} view="shop" selected={typeof listing==="string"?listing:null}/>;}
