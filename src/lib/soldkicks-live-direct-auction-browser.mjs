import {buildDirectAuctionBrowserEntry} from './soldkicks-direct-auction-browser-entry.mjs';
import {isLiveAuctionBrowserScope} from './soldkicks-live-direct-auction-browser-scope.mjs';
import {buildAuctionBuyerSetup} from './soldkicks-direct-auction-buyer-setup.mjs';
import {placeCanonicalAuctionBid} from './soldkicks-live-direct-auction-pipeline.mjs';

const hostActions=new Set(['open_broadcast','prepare','start','cancel','end_broadcast','status']);
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const customer=x=>typeof x==='string'&&/^cus_[A-Za-z0-9]{4,120}$/.test(x);
const method=x=>typeof x==='string'&&/^pm_[A-Za-z0-9]{4,120}$/.test(x);

export function buildLiveAuctionBrowser({scope,viewVerifiedSession,checkTradeAccess,assertLiveReady,rpc,provider,runHost}){
  if(!isLiveAuctionBrowserScope(scope)||![viewVerifiedSession,checkTradeAccess,assertLiveReady,rpc,runHost,
    provider?.reserveCustomer,provider?.createSetupSession,provider?.readSession,provider?.authorizeAndRelease].every(f=>typeof f==='function'))
    return buildDirectAuctionBrowserEntry(undefined);
  const seller=scope.sellerAccountId, host=scope.hostId, merchant=scope.merchantProfileId;
  const buyerEligible=id=>id!==host&&id!==merchant;
  return async request=>{
    let actorId=null,view=null,authorized=null;
    const args=a=>({p_room:a.roomId,p_round:a.roundId,p_buyer:actorId});
    const exact=(r,a)=>r?.roomId===a.roomId&&r.roundId===a.roundId&&r.buyerId===actorId&&
      r.accountId===seller&&id(r.consentId)&&customer(r.customerId);
    const get=async a=>{
      const r=await rpc('soldkicks_auction_get_buyer_setup',args(a));
      return exact(r,a)?r:null;
    };
    const buyerSetup=buildAuctionBuyerSetup({
      lifecycle:{mode:'live',origin:scope.origin,authorize:async a=>a.buyerId===actorId&&
        buyerEligible(actorId)&&authorized?.roomId===a.roomId&&authorized.roundId===a.roundId&&
        ['setup','verify'].includes(authorized.action)},
      store:{scope:'production-private-live',get,
        async reserve(a){
          const old=await get(a);if(old)return old;
          if(!view?.canBid||view.state!=='preparing'||view.roundId!==a.roundId)return null;
          const c=await provider.reserveCustomer({buyerId:actorId,roundId:a.roundId,sellerAccount:seller,customerId:null});
          return customer(c)?rpc('soldkicks_auction_reserve_buyer_setup',{
            ...args(a),p_customer:c,p_version:a.consentVersion,
          }):null;
        },
        bindSession:(a,s)=>rpc('soldkicks_auction_bind_buyer_setup',{...args(a),p_consent:a.consentId,p_session:s}),
        markReady:(a,e)=>rpc('soldkicks_auction_mark_buyer_setup_ready',{...args(a),p_consent:a.consentId,
          p_session:e.sessionId,p_setup:e.setupIntentId,p_method:e.paymentMethodId}),
      },provider
    });
    const projection=async a=>rpc('soldkicks_auction_read_actor_view',{
      p_room:a.roomId,p_actor:actorId,p_host:host,p_account:seller,
    });
    return buildDirectAuctionBrowserEntry({
      liveScope:scope,origin:scope.origin,
      async viewer(){
        const s=await viewVerifiedSession();
        if(!id(s?.id)||s.emailVerified!==true)return null;
        actorId=s.id;
        return {id:actorId,emailVerified:true};
      },
      async authorize(a){
        if(a.actorId!==actorId||!id(a.roomId)||hostActions.has(a.action)&&actorId!==host||
           !hostActions.has(a.action)&&a.action!=='view'&&!buyerEligible(actorId))return false;
        if(!['end_broadcast','cancel'].includes(a.action)&&await checkTradeAccess(actorId)!==true)return false;
        if(await assertLiveReady(a.action)!==true)return false;
        if(a.action==='enroll'||hostActions.has(a.action)&&!a.roundId){authorized=a;return true;}
        view=await projection(a);
        if(view?.roomId!==a.roomId||a.roundId&&view.roundId!==a.roundId)return false;
        if(['setup','verify','shipping'].includes(a.action)&&
          (view?.state!=='preparing'||view.canBid!==true||a.action==='shipping'&&view.cardReady!==true))return false;
        if(a.action==='bid'&&(view.canBid!==true||view.readyToBid!==true||view.state!=='open'))return false;
        authorized=a;return true;
      },
      view:async()=>view,
      enroll:a=>rpc('soldkicks_auction_enroll_pilot_buyer',{p_room:a.roomId,p_actor:actorId,p_host:host,p_account:seller}),
      host:(operation,b)=>runHost(operation,{p_operation:operation,p_room:b.roomId,p_actor:host,
        p_account:seller,p_round:b.roundId??null,p_listing:b.listingId??null,p_opening:b.openingBidCents??null,
        p_buyer_a:null,p_buyer_b:null}),
      async shipping(a){
        return rpc('soldkicks_auction_save_actor_shipping',{p_room:a.roomId,p_round:a.roundId,p_actor:actorId,
          p_host:host,p_account:seller,p_address:a.address});
      },
      buyerSetup,
      async bid(a){
        return placeCanonicalAuctionBid(a,{serviceRpc:rpc,loadVerifiedViewer:async()=>({id:actorId,emailVerified:true}),
          async loadBuyerConsent(c){
            if(c.buyerId!==actorId||c.roundId!==a.roundId||c.sellerAccount!==seller)return null;
            const r=await get(a);
            return r?.state==='ready'&&method(r.paymentMethodId)?{roundId:r.roundId,buyerId:actorId,sellerAccount:seller,
              consentId:r.consentId,customerId:r.customerId,paymentMethodId:r.paymentMethodId,acceptedPaymentTerms:true}:null;
          },holdProvider:provider,
        });
      },
    })(request);
  };
}
