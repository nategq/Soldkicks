import {isMultiSellerSandboxBuyerScope} from './soldkicks-multi-seller-auction-sandbox-buyer-scope.mjs';
import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';

// Candidate, not imported by a route. The caller must authenticate the buyer,
/* authorize the lifecycle and select the matching private storage before use. */
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const isId=(s,r)=>typeof s==='string'&&r.test(s);
const key=s=>isId(s,uuid);
const id=(s,p)=>isId(s,new RegExp('^'+p+'_[A-Za-z0-9_]{3,120}$'));
const v='soldkicks-direct-auction-card-v1';
const state=s=>({state:s});
const ref=value=>typeof value==='string'?value:value?.id;
function customerExact(returned,current){return ref(returned)===current;}

export function buildAuctionBuyerSetup({lifecycle,store,provider}){
  const live=lifecycle?.mode==='live';
  const test=lifecycle?.mode==='isolated-fixture';
  const multi=isMultiSellerSandboxBuyerScope(lifecycle?.previewScope)&&lifecycle?.mode==='multi-seller-hosted-sandbox';
  const preview=(isAuctionPreviewScope(lifecycle?.previewScope)&&lifecycle?.mode==='hosted-sandbox')||multi;
  const origin=lifecycle?.origin;
  const scope=(live&&origin==='https://soldkicks.com'&&store?.scope==='production-private-live')
    ||(test&&typeof origin==='string'&&/^https:\/\/[a-z0-9-]+\.soldkicks\.invalid$/.test(origin)&&store?.scope==='isolated-fixture-test')
    ||(preview&&origin===lifecycle.previewScope.origin&&store?.scope==='hosted-private-test');
  if(!scope||typeof lifecycle.authorize!=='function')throw new Error('Unavailable auction setup composition');
  const roomPath=room=>(multi?'/live/direct-auction-sandbox/':'/live/')+room;
  const setupSession=id=>isId(id,live?/^cs_live_[A-Za-z0-9_]{3,140}$/:/^cs_test_[A-Za-z0-9_]{3,140}$/);
  const exact=(r,a)=>r?.roundId===a.roundId&&r.roomId===a.roomId&&r.buyerId===a.buyerId&&
    id(r.accountId,'acct')&&(!preview||r.accountId===lifecycle.previewScope.sellerAccountId)&&id(r.customerId,'cus')&&key(r.consentId);
  const ready=(r,a)=>exact(r,a)&&setupSession(r.sessionId)&&id(r.paymentMethodId,'pm')&&r.state==='ready';
  async function allow(a){
    return [a?.roomId,a?.roundId,a?.buyerId].every(key)&&(!preview||lifecycle.previewScope.buyerIds.includes(a.buyerId))&&(!multi||(a.roomId===lifecycle.previewScope.roomId&&a.roundId===lifecycle.previewScope.roundId))&&
      await lifecycle.authorize(a)===true;
  }
  return {
    async start(a){
      if(a?.consentVersion!==v||!await allow(a))return state('unavailable');
      // Server store derives exact seller account and buyer Customer from a
      // locked private round/grant record, never from client request fields.
      const r=await store.reserve(a);
      if(ready(r,a))return state('ready');
      if(!exact(r,a)||!['reserved','session_bound'].includes(r.state))return state('unavailable');
      const context={stripeAccount:r.accountId};
      const meta={sk_scope:v,sk_round:r.roundId,sk_consent:r.consentId,sk_room:r.roomId};
      let evidence;
      if(r.state==='session_bound'){
        if(!setupSession(r.sessionId))return state('unavailable');
        evidence=await provider.readSession(r.sessionId,context);
      }else{
        // Expired/unknown reservations require operator reconciliation, not
        // another Session under a different key. The DB is the authority.
        if(r.mayReplay!==true)return state('pending');
        evidence=await provider.createSetupSession({
          mode:'setup',currency:'usd',allowed_payment_method_types:['card'],customer:r.customerId,metadata:meta,
          setup_intent_data:{metadata:meta},
          success_url:origin+roomPath(r.roomId)+'?auctionCard=complete',
          cancel_url:origin+roomPath(r.roomId)+'?auctionCard=canceled',
        },{...context,idempotencyKey:'sk-auction-buyer-setup-'+r.consentId});
      }
      const s=evidence?.session;
      if(evidence?.stripeAccount!==r.accountId||!setupSession(s?.id)||
        (r.sessionId&&s.id!==r.sessionId)||s.livemode!==live||s.mode!=='setup'||
        !customerExact(s.customer,r.customerId)||Object.keys(meta).some(k=>s.metadata?.[k]!==meta[k]))
        return state('pending');
      if(r.state==='reserved'&&await store.bindSession(r,s.id)!==true)return state('pending');
      if(s.status!=='open'||typeof s.url!=='string')return state('pending');
      try{
        const url=new URL(s.url);
        if(url.origin!=='https://checkout.stripe.com'||url.username||url.password)return state('pending');
        return {state:'setup',url:url.href};
      }catch{return state('pending');}
    },
    async verify(a){
      if(!await allow(a))return state('unavailable');
      const r=await store.get(a);
      if(ready(r,a))return state('ready');
      if(!exact(r,a)||r.state!=='session_bound'||!setupSession(r.sessionId))return state('not_ready');
      const e=await provider.readSession(r.sessionId,{stripeAccount:r.accountId,expand:['setup_intent.payment_method']});
      const s=e?.session, setup=s?.setup_intent, pm=setup?.payment_method;
      const matchesMeta=o=>o?.sk_scope===v&&o.sk_round===r.roundId&&o.sk_consent===r.consentId&&o.sk_room===r.roomId;
      if(e?.stripeAccount!==r.accountId||s?.id!==r.sessionId||s.livemode!==live||s.mode!=='setup'||s.status!=='complete'||
        !customerExact(s.customer,r.customerId)||!matchesMeta(s.metadata)||!id(setup?.id,'seti')||
        setup.livemode!==live||setup.usage!=='off_session'||setup.status!=='succeeded'||
        !customerExact(setup.customer,r.customerId)||!matchesMeta(setup.metadata)||
        !id(pm?.id,'pm')||pm.livemode!==live||pm.type!=='card'||!customerExact(pm.customer,r.customerId))
        return state('not_ready');
      return state(await store.markReady(r,{sessionId:s.id,setupIntentId:setup.id,paymentMethodId:pm.id})===true?'ready':'pending');
    },
  };
}
