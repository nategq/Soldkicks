import {viewer} from '@/lib/server';
import {buildMultiSellerSandboxBrowser} from './soldkicks-multi-seller-auction-sandbox-browser.mjs';
import {multiSellerSandboxWorker,readMultiSellerAuctionSandboxScope} from './soldkicks-multi-seller-auction-sandbox-transport.mjs';
import {multiSellerAuctionSandboxRuntime} from './soldkicks-multi-seller-auction-sandbox-runtime';

export function hostedMultiSellerSandboxBrowser(){
  return buildMultiSellerSandboxBrowser({
    makeStripe:multiSellerAuctionSandboxRuntime.makeStripe,
    async settleDueRound(roomId:string,roundId:string){
      const scope=readMultiSellerAuctionSandboxScope(process.env);
      if(!scope)return false;
      const response=await multiSellerSandboxWorker(new Request(
        scope.origin+'/api/internal/auction-multi-seller-sandbox-worker',{
          method:'POST',
          headers:{'Content-Type':'application/json',
            Authorization:'Bearer '+process.env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WORKER_SECRET},
          body:JSON.stringify({roomId,roundId}),
        }),multiSellerAuctionSandboxRuntime);
      return response.ok;
    },
    async viewer(){
      const x=await viewer();
      return x?{id:x.id,emailVerified:Boolean(x.email_confirmed_at),isAnonymous:Boolean(x.is_anonymous)}:null;
    },
    async rpc(name,args){
      if(!['browser_actor','browser_draft','browser_draft_enhanced','close_empty_round','browser_payment_frame','get_buyer_setup','reserve_buyer_setup','bind_buyer_setup',
        'mark_buyer_setup_ready','save_actor_shipping','write_verified_bid','write_verified_max_bid'].some(op=>name==='soldkicks_auction_multi_test_'+op))
        throw Error('Sandbox room unavailable');
      return multiSellerAuctionSandboxRuntime.rpc(name,args);
    },
  });
}
