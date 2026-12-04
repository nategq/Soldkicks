import {admin,RequestError} from '@/lib/server';

type Input={actorId:string;listingId:string;reason:string};
type Takedown={listingId:string;roomId:string|null;alreadyHidden:boolean};

// Only call this from an authenticated admin route. The RPC independently
// checks the actor against the verified configured administrator as well.
export async function moderateListingTakedown({actorId,listingId,reason}:Input):Promise<Takedown>{
  const email=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if(!email)throw new RequestError('Listing moderation is temporarily unavailable.',503);
  const result=await admin().rpc('moderator_hide_listing',{
    p_actor:actorId,p_admin_email:email,p_listing:listingId,p_reason:reason,
  });
  if(result.error?.code==='P0001'){
    if(result.error.message==='Listing not found')throw new RequestError('Listing not found',404);
    if(/administrator|moderator|not authorized/i.test(result.error.message))throw new RequestError('Admin only',403);
    throw new RequestError(result.error.message,409);
  }
  if(result.error||!result.data)throw result.error??new Error('Listing moderation did not return a result');
  return result.data as Takedown;
}
