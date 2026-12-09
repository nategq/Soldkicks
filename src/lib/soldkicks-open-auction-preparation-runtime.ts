import {admin,viewer} from '@/lib/server';
import {buildOpenAuctionPreparation,readOpenAuctionPreparationScope} from './soldkicks-open-auction-preparation.mjs';

export function openAuctionPreparationRuntime(){
  return buildOpenAuctionPreparation({
    scope:readOpenAuctionPreparationScope(),
    async viewer(){
      const user=await viewer();
      return user?{id:user.id,emailVerified:Boolean(user.email_confirmed_at),isAnonymous:Boolean(user.is_anonymous)}:null;
    },
    async stage({actorId,roomId,roundId,listingId,openingCents}){
      // SQL locks an independently authorized immutable mapping first. This
      // lane never creates/freezes a mapping or picks a seller/account.
      const {data,error}=await admin().rpc('soldkicks_auction_stage_multi_seller_admission_v1',{
        p_actor:actorId,p_room:roomId,p_round:roundId,p_listing:listingId,p_opening:openingCents,
      });
      return error?null:data;
    },
    async retire({actorId,roomId,roundId}){
      const {data,error}=await admin().rpc('soldkicks_auction_retire_multi_seller_admission_v1',{
        p_actor:actorId,p_room:roomId,p_round:roundId,
      });
      return !error&&data===true;
    },
  });
}
