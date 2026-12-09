import {admin,viewer} from '@/lib/server';
import {buildOpenAuctionObservation,readOpenAuctionObservationScope} from './soldkicks-open-auction-observation.mjs';

export function openAuctionObservationRuntime(){
  return buildOpenAuctionObservation({
    scope:readOpenAuctionObservationScope(),
    async viewer(){
      const user=await viewer();
      return user?{id:user.id,emailVerified:Boolean(user.email_confirmed_at),isAnonymous:Boolean(user.is_anonymous)}:null;
    },
    async readActor({roomId,roundId,actorId}:{roomId:string;roundId:string|null;actorId:string}){
      // Strict single read-only RPC. Never invoke paid pilot RPCs or fallback.
      const {data,error}=await admin().rpc('soldkicks_auction_read_multi_seller_admission_v1',{
        p_room:roomId,p_round:roundId,p_actor:actorId,
      });
      if(error)throw Error('Auction draft unavailable');
      return data;
    },
  });
}
