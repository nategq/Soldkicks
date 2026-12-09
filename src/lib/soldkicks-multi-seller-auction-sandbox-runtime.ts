import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {readMultiSellerAuctionSandboxScope} from './soldkicks-multi-seller-auction-sandbox-transport.mjs';

export const multiSellerAuctionSandboxRuntime={
  env:process.env,
  viewer,
  makeStripe(key:string){
    const scope=readMultiSellerAuctionSandboxScope(process.env);
    if(scope?.key!==key)throw Error('Isolated auction Sandbox is unavailable');
    return new Stripe(key,{timeout:7000,maxNetworkRetries:0});
  },
  async rpc(name:string,args:Record<string,unknown>){
    if(!readMultiSellerAuctionSandboxScope(process.env)||!/^soldkicks_auction_multi_seller_sandbox_[a-z_]+$/.test(name))
      throw Error('Isolated auction Sandbox is unavailable');
    const {data,error}=await admin().rpc(name,args);
    if(error)throw Error('Isolated auction Sandbox database is unavailable');
    return data;
  },
};
