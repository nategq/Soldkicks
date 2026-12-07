// No Next route imports this module. Payments cannot be enabled by setting
// an environment variable. This is a starting boundary for the future
// public bid and private scheduler routes after provider/DB review.
import {requireListingTradeAccess,requireMarketplaceAccess,RequestError,viewer} from './server';
import {createDirectAuctionEntry} from './soldkicks-live-direct-auction-entry.mjs';

type ServiceRpc=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type CandidatePorts=Omit<Parameters<typeof createDirectAuctionEntry>[0],
  'viewVerifiedSession'|'checkBidTradeAccess'> & {serviceRpc:ServiceRpc};

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function createNextDirectAuctionEntry(ports:CandidatePorts){
  return createDirectAuctionEntry({
    ...ports,
    async viewVerifiedSession(){
      // getUser() via viewer() verifies the signed Supabase session server-side.
      const user=await viewer();
      return user&&!user.is_anonymous ? {id:user.id,emailVerified:Boolean(user.email_confirmed_at)} : null;
    },
    async checkBidTradeAccess({buyerId,roomId,roundId}:{buyerId:string;roomId:string;roundId:string}){
      try{
        await requireMarketplaceAccess(buyerId,true);
        const candidate=await ports.serviceRpc('soldkicks_auction_read_exact_room_round',{
          p_room:roomId,p_round:roundId,
        }) as {roomId?:string;roundId?:string;listingId?:string}|null;
        if(candidate?.roomId!==roomId||candidate.roundId!==roundId||
          typeof candidate.listingId!=='string'||!uuid.test(candidate.listingId))return false;
        await requireListingTradeAccess(candidate.listingId,buyerId);
        return true;
      }catch(error){
        if(error instanceof RequestError&&[403,409].includes(error.status))return false;
        throw error;
      }
    },
  });
}
