import {viewer} from '@/lib/server';
import {buildMultiSellerSandboxBrowser} from './soldkicks-multi-seller-auction-sandbox-browser.mjs';
import {multiSellerAuctionSandboxRuntime} from './soldkicks-multi-seller-auction-sandbox-runtime';

export function hostedMultiSellerSandboxBrowser(){
  return buildMultiSellerSandboxBrowser({
    makeStripe:multiSellerAuctionSandboxRuntime.makeStripe,
    async viewer(){
      const x=await viewer();
      return x?{id:x.id,emailVerified:Boolean(x.email_confirmed_at),isAnonymous:Boolean(x.is_anonymous)}:null;
    },
    async rpc(name,args){
      if(!['browser_actor','browser_draft','close_empty_round','browser_payment_frame','get_buyer_setup','reserve_buyer_setup','bind_buyer_setup',
        'mark_buyer_setup_ready','save_actor_shipping','read_bid_retry','read_exact_room_round','reserve_entry',
        'record_released_entry','write_verified_bid'].some(op=>name==='soldkicks_auction_multi_test_'+op))
        throw Error('Sandbox room unavailable');
      return multiSellerAuctionSandboxRuntime.rpc(name,args);
    },
  });
}
