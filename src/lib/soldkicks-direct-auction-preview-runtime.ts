import Stripe from 'stripe';
import {rehearsalRoomId} from './soldkicks-auction-rehearsal-room.mjs';
import {rehearsalRoomDecision} from './soldkicks-auction-rehearsal-access.mjs';
import {admin} from '@/lib/server';
import {buildAuctionPreviewBrowser} from './soldkicks-direct-auction-preview-browser.mjs';
import {createNextAuctionPreviewBrowser} from './soldkicks-direct-auction-preview-next';
import {buildAuctionPreviewStripeProvider} from './soldkicks-direct-auction-preview-provider.mjs';
import {buildHostedAuctionPreviewHost} from './soldkicks-direct-auction-preview-host.mjs';
import {buildHostedAuctionPreviewBuyerAdapters} from './soldkicks-direct-auction-preview-buyer.mjs';
import {readAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';

async function rpc(name:string,args:Record<string,unknown>){
  // Test-only RPC lane. Never delegate to an existing similarly named live RPC.
  if(!readAuctionPreviewScope()||!/^soldkicks_auction_preview_[a-z_]+$/.test(name))
    throw Error('Auction rehearsal is unavailable');
  const {data,error}=await admin().rpc(name,args);
  if(error)throw Error('Auction rehearsal database is unavailable');
  return data;
}

export function hostedAuctionPreviewBrowser(){
  const scope=readAuctionPreviewScope();
  if(!scope||typeof scope.stripeKey!=='string')return buildAuctionPreviewBrowser();
  const stripe=new Stripe(scope.stripeKey,{timeout:7000,maxNetworkRetries:0});
  const provider=buildAuctionPreviewStripeProvider({scope,stripe});
  const buyer=buildHostedAuctionPreviewBuyerAdapters({scope,provider,rpc});
  return createNextAuctionPreviewBrowser(scope,{
    mode:'hosted-sandbox',sellerAccountId:scope.sellerAccountId,
    ...buildHostedAuctionPreviewHost({scope,rpc}),
    bid:buyer.bid,
    async setup(a){return buyer.setup(a);},
    async verify(a){return buyer.verify(a);},
  });
}

// The same authenticated actor and room access checks govern the UI and API.
// No provider is initialized by the server-rendered Studio/viewer mount check.
export async function hostedAuctionPreviewPanelAvailable(room:{id:string;seller_id:string},user:{
  id:string;email_confirmed_at?:string|null;is_anonymous?:boolean
}|null){
  const scope=readAuctionPreviewScope();
  if(!scope||!user?.email_confirmed_at||user.is_anonymous||room.seller_id!==scope.hostId||
     !(user.id===scope.hostId||scope.buyerIds.includes(user.id)))return false;
  try{
    const p=await rpc('soldkicks_auction_preview_assert_scope',{
      p_host:scope.hostId,p_account:scope.sellerAccountId,p_buyers:scope.buyerIds,
    });
    if(p?.state!=='sandbox_verified'||p.databaseRef!=='uorfkmptxsgwdkezacyc')return false;
    return await buildHostedAuctionPreviewHost({scope,rpc}).checkRoomAccess({
      hostId:scope.hostId,sellerAccountId:scope.sellerAccountId,actorId:user.id,roomId:room.id,action:'view',
    });
  }catch{return false;}
}

// The reserved fixture is never loaded from public.live_streams. The same
// provider-free DB attestation and exact role are checked before rendering.
export async function hostedPrivateAuctionRehearsalRole(roomId:string,user:{
  id:string;email_confirmed_at?:string|null;is_anonymous?:boolean
}|null):Promise<'host'|'viewer'|null>{
  const scope=readAuctionPreviewScope();
  const d=rehearsalRoomDecision({scope,roomId,user});
  if(!scope||!d)return null;
  try{
    const proof=await rpc('soldkicks_auction_preview_assert_scope',{
      p_host:scope.hostId,p_account:scope.sellerAccountId,p_buyers:scope.buyerIds,
    });
    if(proof?.state!=='sandbox_verified'||proof.databaseRef!=='uorfkmptxsgwdkezacyc')return null;
    const allowed=await buildHostedAuctionPreviewHost({scope,rpc}).checkRoomAccess({
      hostId:scope.hostId,sellerAccountId:scope.sellerAccountId,actorId:d.actorId,roomId:rehearsalRoomId,action:d.action,
    });
    return allowed?d.role as 'host'|'viewer':null;
  }catch{return null;}
}
