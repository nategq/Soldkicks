import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';
import {buildAuctionBuyerSetup} from './soldkicks-direct-auction-buyer-setup.mjs';
import {placeCanonicalAuctionBid} from './soldkicks-live-direct-auction-pipeline.mjs';

const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const stripeId=(x,p)=>typeof x==='string'&&new RegExp('^'+p+'_[A-Za-z0-9]{4,120}$').test(x);
const privatePort='soldkicks_auction_preview_';
const bidRpcs=new Set(['read_bid_retry','read_exact_room_round','reserve_entry','record_released_entry','write_verified_bid']);
const unavailable={state:'unavailable'};

// Called only after the browser wrapper verifies the signed actor and its
// separate, test-mode database attestation. No service DB parameters from UI.
export function buildHostedAuctionPreviewBuyerAdapters({scope,provider,rpc}){
  if(!isAuctionPreviewScope(scope)||typeof rpc!=='function'||
     ![provider?.reserveCustomer,provider?.authorizeAndRelease,provider?.createSetupSession,provider?.readSession]
       .every(f=>typeof f==='function'))throw Error('Hosted auction Sandbox is unavailable');
  const seller=scope.sellerAccountId;
  const allowed=x=>scope.buyerIds.includes(x?.actorId)&&x.hostId===scope.hostId&&
    x.sellerAccountId===seller&&uuid(x.roomId)&&uuid(x.roundId);
  const db=(name,args)=>rpc(privatePort+name,args);
  const arg=x=>({p_room:x.roomId,p_round:x.roundId,p_buyer:x.buyerId,p_account:seller});
  const exact=(r,a)=>r?.roomId===a.roomId&&r.roundId===a.roundId&&r.buyerId===a.buyerId&&
    r.accountId===seller&&uuid(r.consentId)&&stripeId(r.customerId,'cus');
  const get=async a=>{
    const r=await db('get_buyer_setup',arg(a));
    return exact(r,a)?r:null;
  };
  const setup=buildAuctionBuyerSetup({
    lifecycle:{mode:'hosted-sandbox',origin:scope.origin,previewScope:scope,authorize:async a=>scope.buyerIds.includes(a.buyerId)},
    store:{
      scope:'hosted-private-test',get,
      async reserve(a){
        const existing=await get(a);
        if(existing)return existing;
        const room=await db('read_actor_view',{p_room:a.roomId,p_actor:a.buyerId,p_host:scope.hostId,p_account:seller});
        if(room?.roomId!==a.roomId||room.roundId!==a.roundId||room.state!=='preparing'||room.canBid!==true)return null;
        const customer=await provider.reserveCustomer({buyerId:a.buyerId,sellerAccount:seller,customerId:null});
        if(!stripeId(customer,'cus'))return null;
        return db('reserve_buyer_setup',{...arg(a),p_customer:customer,p_version:a.consentVersion});
      },
      bindSession:(a,session)=>db('bind_buyer_setup',{...arg(a),p_consent:a.consentId,p_session:session}),
      markReady:(a,e)=>db('mark_buyer_setup_ready',{...arg(a),p_consent:a.consentId,p_session:e.sessionId,
        p_setup_intent:e.setupIntentId,p_method:e.paymentMethodId}),
    },provider
  });
  return {
    setup:a=>allowed(a)?setup.start({roomId:a.roomId,roundId:a.roundId,buyerId:a.actorId,consentVersion:a.consentVersion}):unavailable,
    verify:a=>allowed(a)?setup.verify({roomId:a.roomId,roundId:a.roundId,buyerId:a.actorId}):unavailable,
    async bid(a){
      if(!allowed(a))return unavailable;
      return placeCanonicalAuctionBid({roomId:a.roomId,roundId:a.roundId,bidId:a.bidId,amountCents:a.amountCents},{
        previewScope:scope,
        serviceRpc(name,args){
          const fn=name.replace(/^soldkicks_auction_/,'');
          if(!bidRpcs.has(fn))throw Error('Unexpected auction bid operation');
          return db(fn,args);
        },
        loadVerifiedViewer:async()=>({id:a.actorId,emailVerified:true}),
        async loadBuyerConsent(c){
          if(c.roundId!==a.roundId||c.buyerId!==a.actorId||c.sellerAccount!==seller)return null;
          const r=await get({...a,buyerId:a.actorId});
          return r?.state==='ready'&&stripeId(r.paymentMethodId,'pm')?{roundId:r.roundId,buyerId:r.buyerId,
            sellerAccount:seller,acceptedPaymentTerms:true,consentId:r.consentId,customerId:r.customerId,
            paymentMethodId:r.paymentMethodId}:null;
        },
        holdProvider:provider,
      });
    }
  };
}
