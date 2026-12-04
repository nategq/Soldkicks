import {createHash} from 'node:crypto';

const SITE='https://soldkicks.com';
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

function safeLink(path:string){
  if(!/^\/(?!\/)/.test(path)||path.length>400||/[\u0000-\u001f\u007f\\]/.test(path))return null;
  try{
    const decoded=decodeURIComponent(path);
    if(/^\/[/\\]/.test(decoded)||/[\u0000-\u001f\u007f]/.test(decoded))return null;
    const url=new URL(path,SITE);
    return url.origin===SITE?url.href:null;
  }catch{return null;}
}

function htmlEscape(value:string){
  const escapes:Record<string,string>={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
  return value.replace(/[&<>"']/g,char=>escapes[char]);
}

export function renderMarketplaceNotice({subject,title,message,href,cta,secondaryHref,secondaryCta}:MarketplaceNotice){
  const link=safeLink(href);
  const other=secondaryHref?safeLink(secondaryHref):null;
  if(!link||Boolean(secondaryHref)!==Boolean(secondaryCta)||(secondaryHref&&!other)||
    !subject.trim()||subject.length>160||/[\r\n\u0000-\u001f\u007f]/.test(subject)||
    !title.trim()||title.length>160||!message.trim()||message.length>1000||
    !cta.trim()||cta.length>80||(secondaryCta&&secondaryCta.length>80))return null;
  const secondary=other&&secondaryCta?'<p style="margin:16px 0 0"><a href="'+htmlEscape(other)+'" style="color:#006bb6;font-weight:bold">'+htmlEscape(secondaryCta)+'</a></p>':'';
  return {
    subject,
    text:[title,message,cta+': '+link,...(other&&secondaryCta?[secondaryCta+': '+other]:[]),'Need help? support@soldkicks.com'].join('\n\n'),
    html:'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>'
      +'<body style="margin:0;padding:0;background-color:#f4f6fa;color:#142036;font:16px/1.6 Arial,sans-serif">'
      +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f6fa"><tr><td align="center" style="padding:18px 12px">'
      +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:540px;border-top:6px solid #006bb6;border-radius:10px">'
      +'<tr><td align="center" style="padding:22px 20px 10px"><img src="https://soldkicks.com/soldkicks-email-logo.png" width="190" height="96" alt="SoldKicks" style="display:block;max-width:100%;height:auto;border:0"></td></tr>'
      +'<tr><td style="padding:8px 22px 26px"><p style="margin:0;color:#006bb6;font-size:14px;font-weight:bold">👟 SOLDKICKS UPDATE</p>'
      +'<h1 style="margin:8px 0 14px;font-size:28px;line-height:1.2">'+htmlEscape(title)+'</h1>'
      +'<p style="margin:0 0 20px">'+htmlEscape(message)+'</p>'
      +'<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#f58426" style="border-radius:8px"><a href="'+htmlEscape(link)+'" style="display:inline-block;padding:13px 18px;border-radius:8px;color:#142036;font-weight:bold;text-decoration:none">'+htmlEscape(cta)+'</a></td></tr></table>'
      +secondary+'<p style="margin:22px 0 0;color:#43506a;font-size:14px">Need help? <a href="mailto:support@soldkicks.com" style="color:#005a9c">Contact SoldKicks Support</a>.</p>'
      +'</td></tr></table></td></tr></table></body></html>',
  };
}

export function orderNoticeEligible(order:{payment_livemode:boolean|null;stripe_session_id:string|null;stripe_payment_intent_id?:string|null;status:string},type:'purchase'|'shipping'){
  if(order.payment_livemode!==true||(!order.stripe_session_id?.startsWith('cs_live_')&&!order.stripe_payment_intent_id?.startsWith('pi_')))return false;
  return (type==='purchase'?['paid','awaiting_shipment','shipped','delivered']:['shipped','delivered']).includes(order.status);
}
