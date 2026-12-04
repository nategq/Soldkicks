import {after} from 'next/server';
import {z} from 'zod';
import {account,admin,endpoint,RequestError} from '@/lib/server';
import {runStorefrontSettlement,storefrontSettlementEnabled} from '@/lib/storefront-settlement';

const input=z.discriminatedUnion('action',[
  z.object({action:z.literal('end_now'),listingId:z.uuid()}).strict(),
  z.object({action:z.literal('messages'),listingId:z.uuid(),enabled:z.boolean()}).strict(),
]);

type EndedRow={ends_at:string;had_bids:boolean;already_closed:boolean;settlement_ready:boolean};

export const POST=endpoint(async request=>{
  const seller=await account();
  if(!seller.seller_verified)throw new RequestError('Complete seller verification first.',403);
  const action=input.parse(await request.json());
  const client=admin();
  if(action.action==='messages'){
    const {data,error}=await client.rpc('set_storefront_bid_messages',{
      p_seller:seller.id,p_listing:action.listingId,p_enabled:action.enabled,
    });
    if(error?.code==='P0001')throw new RequestError(error.message,409);
    if(error)throw error;
    if(typeof data!=='boolean')throw new Error('Missing bid message setting.');
    return {enabled:data};
  }
  const {data,error}=await client.rpc('end_storefront_bid_now',{
    p_seller:seller.id,p_listing:action.listingId,
  }).single<EndedRow>();
  if(error?.code==='P0001')throw new RequestError(error.message,409);
  if(error||!data)throw error??new Error('No closed storefront bid returned.');
  const sandbox=data.settlement_ready&&storefrontSettlementEnabled();
  if(sandbox&&!data.already_closed){
    // The persisted deadline closes bids immediately. The due-only cron retries
    // if this Sandbox attempt does not finish after the response.
    after(async()=>{
      try {await runStorefrontSettlement(action.listingId);}
      catch {console.warn('Storefront Preview settlement deferred to its worker');}
    });
  }
  return {
    endsAt:data.ends_at,hadBids:data.had_bids,alreadyClosed:data.already_closed,
    settlement:!data.had_bids?'no_bids':sandbox?'sandbox_queued':'preview_only',
  };
});
