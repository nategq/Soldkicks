import type {db} from '@/lib/server';
import type {VerifiedReviewPage} from './verified-buyer-review';

type Client=Awaited<ReturnType<typeof db>>;
type Scope={official:true}|{official:false;sellerId:string};
export type BuyerReviewState='eligible'|'submitted';

export async function verifiedBuyerReviews(client:Client,scope:Scope,offset=0):Promise<VerifiedReviewPage|null>{
  const {data,error}=await client.rpc('verified_buyer_reviews',{
    p_seller:scope.official?null:scope.sellerId,p_official:scope.official,p_offset:offset,
  });
  if(error)return null;
  return data as VerifiedReviewPage|null;
}

export async function buyerReviewStates(client:Client,ids:string[]):Promise<Map<string,BuyerReviewState>>{
  const pages=Array.from({length:Math.ceil(ids.length/100)},(_,index)=>ids.slice(index*100,(index+1)*100));
  const results=await Promise.all(pages.map(p_orders=>client.rpc('buyer_review_states',{p_orders})));
  const states=new Map<string,BuyerReviewState>();
  for(const {data,error} of results){
    if(!error)for(const row of (data??[]) as {order_id:string;state:BuyerReviewState}[])states.set(row.order_id,row.state);
  }
  return states;
}
