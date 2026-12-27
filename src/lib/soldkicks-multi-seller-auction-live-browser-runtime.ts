import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {buildMultiSellerLiveBrowser,liveMultiSellerRoomEnvironment,verifiedIndependentLiveHost} from './soldkicks-multi-seller-auction-live-browser.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const prefix='soldkicks_auction_multi_live_';
const readonlyOrEligibility=new Set(['soldkicks_auction_read_multi_seller_binding','soldkicks_auction_record_multi_seller_eligibility']);
// Setup-only bidding: no entry-hold RPCs are reachable from the browser
// runtime. Legacy hold cleanup runs through the scheduler route's own
// two-name allowlist (list/finish_entry_hold_cleanup), not this port.
const allowed=new Set(['assert_scope','browser_room','browser_actor','browser_prepare','browser_prepare_v2','browser_cancel','browser_setup','publish','write_bid','write_bid_v2']);
async function rpc(name:string,args:Record<string,unknown>){
 if(!liveMultiSellerRoomEnvironment(process.env)||(!readonlyOrEligibility.has(name)&&(!name.startsWith(prefix)||!allowed.has(name.slice(prefix.length)))))
   throw Error('Independent auction unavailable');
 const {data,error}=await admin().rpc(name,args);
 if(error)throw Error('Independent auction storage unavailable');
 return data;
}

function makeStripe(key:string){
 if(key!==process.env.SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY||!/^rk_live_[A-Za-z0-9]{16,}$/.test(key))
   throw Error('Independent auction card connection unavailable');
 return new Stripe(key,{timeout:7000,maxNetworkRetries:0});
}
export function approvedMultiSellerCanHost(user:{id:string;email_confirmed_at?:string|null;is_anonymous?:boolean}|null){
 return verifiedIndependentLiveHost({env:process.env,user,rpc,makeStripe});
}
export function hostedMultiSellerLiveBrowser(){
 return buildMultiSellerLiveBrowser({
   env:process.env,rpc,
   async viewer(){
     const u=await viewer();
     return u?{id:u.id,emailVerified:Boolean(u.email_confirmed_at),isAnonymous:u.is_anonymous!==false}:null;
   },
   makeStripe,
 });
}
export async function isCanonicalMultiSellerPaidAuctionRoom(roomId:string){
 if(!liveMultiSellerRoomEnvironment(process.env))return false;
 if(!uuid.test(roomId))return null;
 // Before this lane has ever been enabled the optional classifier cannot
 // disrupt legacy room functions. Once deployed, its classification survives
 // an incident stop, independently of worker/buyer/Stripe configuration.
 if(process.env.SOLDKICKS_MULTI_SELLER_AUCTION_ROOM_FENCE!=='installed')return false;
 try{
   const active=await rpc(prefix+'browser_room',{p_room:roomId});
   return typeof active==='boolean'?active:null;
 }catch{return null;}
}
