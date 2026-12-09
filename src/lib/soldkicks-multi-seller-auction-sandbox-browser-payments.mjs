import {assertMultiSellerSandboxSeller,readMultiSellerAuctionSandboxScope} from './soldkicks-multi-seller-auction-sandbox-transport.mjs';
import {buildAuctionBuyerSetup} from './soldkicks-direct-auction-buyer-setup.mjs';
import {buildMultiSellerSandboxBuyerStripeProvider} from './soldkicks-direct-auction-preview-provider.mjs';
import {issueMultiSellerSandboxBuyerScope} from './soldkicks-multi-seller-auction-sandbox-buyer-scope.mjs';
import {validShipTo} from './soldkicks-direct-auction-browser-entry.mjs';

const prefix='soldkicks_auction_multi_test_';
const outcome=state=>({state});
const id=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[A-Za-z0-9]{4,120}$').test(x);
export async function runMultiSellerSandboxBuyerAction({env,rpc,makeStripe,actor,args,body}){
 const frame=await rpc(prefix+'browser_payment_frame',{...args,p_round:body.roundId});
 const scope=issueMultiSellerSandboxBuyerScope({env,attestation:frame,actorId:actor,roomId:body.roomId,roundId:body.roundId});
 if(!scope)return outcome('unavailable');
 const seller=scope.sellerAccountId;
 const base={p_room:scope.roomId,p_round:scope.roundId,p_buyer:actor};
 const db=(n,p)=>rpc(prefix+n,p);
 const get=async()=>{
   const x=await db('get_buyer_setup',base);
   return x?.roomId===scope.roomId&&x.roundId===scope.roundId&&x.buyerId===actor&&x.accountId===seller&&id(x.customerId,'cus')?x:null;
 };
 if(body.action==='shipping'){
   if(frame.roundState!=='preparing'||frame.cardReady!==true||!validShipTo(body.address))return outcome('unavailable');
   return outcome(await db('save_actor_shipping',{p_room:scope.roomId,p_round:scope.roundId,p_actor:actor,
     p_host:scope.hostId,p_account:seller,p_address:body.address})===true?'saved':'unavailable');
 }
 if(body.action==='bid'||body.action==='max_bid'){
   if(frame.roundState!=='open'||frame.readyToBid!==true)return outcome('unavailable');
   const max=body.action==='max_bid';
   const result=await db(max?'write_verified_max_bid':'write_verified_bid',
     {p_round:scope.roundId,p_buyer:actor,p_bid:body.bidId,p_amount:max?body.maxCents:body.amountCents});
   return outcome(result?.outcome??'review');
 }
 if(typeof makeStripe!=='function')return outcome('unavailable');
 const sellerScope=readMultiSellerAuctionSandboxScope(env);
 if(!sellerScope||sellerScope.origin!==scope.origin||sellerScope.platform!==scope.platformAccountId)return outcome('unavailable');
 const stripe=makeStripe(sellerScope.key);
 try{await assertMultiSellerSandboxSeller(stripe,sellerScope,seller,scope.hostId);}
 catch{return outcome('unavailable');}
 const provider=buildMultiSellerSandboxBuyerStripeProvider({scope,stripe});
 if(frame.roundState!=='preparing'||!['setup','verify'].includes(body.action))return outcome('unavailable');
 const setup=buildAuctionBuyerSetup({
   lifecycle:{mode:'multi-seller-hosted-sandbox',previewScope:scope,origin:scope.origin,authorize:async a=>a.buyerId===actor},
   store:{scope:'hosted-private-test',get,async reserve(a){
     const old=await get(); if(old)return old;
     const customer=await provider.reserveCustomer({buyerId:actor,roundId:scope.roundId,sellerAccount:seller,customerId:null});
     return id(customer,'cus')?db('reserve_buyer_setup',{...base,p_customer:customer,p_version:a.consentVersion}):null;
   },
   bindSession:(a,x)=>db('bind_buyer_setup',{...base,p_consent:a.consentId,p_session:x}),
   markReady:(a,x)=>db('mark_buyer_setup_ready',{...base,p_consent:a.consentId,p_session:x.sessionId,
     p_setup:x.setupIntentId,p_method:x.paymentMethodId})},provider,
 });
 const input={roomId:scope.roomId,roundId:scope.roundId,buyerId:actor};
 return body.action==='setup'?setup.start({...input,consentVersion:body.consentVersion}):setup.verify(input);
}
