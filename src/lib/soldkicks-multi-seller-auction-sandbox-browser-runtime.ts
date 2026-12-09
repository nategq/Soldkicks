import {viewer} from '@/lib/server';
import {buildMultiSellerSandboxBrowser} from './soldkicks-multi-seller-auction-sandbox-browser.mjs';
import {multiSellerAuctionSandboxRuntime} from './soldkicks-multi-seller-auction-sandbox-runtime';

export function hostedMultiSellerSandboxBrowser(){
  return buildMultiSellerSandboxBrowser({
    async viewer(){
      const x=await viewer();
      return x?{id:x.id,emailVerified:Boolean(x.email_confirmed_at),isAnonymous:Boolean(x.is_anonymous)}:null;
    },
    async rpc(name,args){
      if(!['soldkicks_auction_multi_test_browser_actor','soldkicks_auction_multi_test_browser_draft'].includes(name))
        throw Error('Sandbox room unavailable');
      return multiSellerAuctionSandboxRuntime.rpc(name,args);
    },
  });
}
