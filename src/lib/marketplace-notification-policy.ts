import {createHash} from 'node:crypto';

import {renderSoldKicksTransactionalEmail} from './soldkicks-transactional-email.mjs';
export type MarketplaceNotice={
  userId:string; kind:string; eventId:string; subject:string;
  title:string; message:string; href:string; cta:string;
  secondaryHref?:string; secondaryCta?:string;
};

export function marketplaceNoticeKey({userId,kind,eventId}:Pick<MarketplaceNotice,'userId'|'kind'|'eventId'>){
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)||
    !/^[a-z][a-z0-9_-]{0,63}$/.test(kind)||!eventId||eventId.length>200||/[\u0000-\u001f\u007f]/.test(eventId))return null;
  return createHash('sha256').update(JSON.stringify([userId.toLowerCase(),kind,eventId])).digest('hex');
}

export function renderMarketplaceNotice(notice:MarketplaceNotice){
  return renderSoldKicksTransactionalEmail(notice);
}

export function orderNoticeEligible(order:{payment_livemode:boolean|null;stripe_session_id:string|null;stripe_payment_intent_id?:string|null;status:string},type:'purchase'|'shipping'){
  if(order.payment_livemode!==true||(!order.stripe_session_id?.startsWith('cs_live_')&&!order.stripe_payment_intent_id?.startsWith('pi_')))return false;
  return (type==='purchase'?['paid','awaiting_shipment','shipped','delivered']:['shipped','delivered']).includes(order.status);
}
