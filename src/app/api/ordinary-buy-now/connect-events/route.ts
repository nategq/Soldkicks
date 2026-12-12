import {ordinaryConfig,ordinaryRuntime} from '@/lib/ordinary-buy-now-runtime';
import {verifyOrdinaryConnectEvent,verifyOrdinaryV2ConnectEvent} from '@/lib/ordinary-buy-now-connect-event';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';
import {findOrdinarySellerByAccount,reconcileOrdinarySeller} from '@/lib/ordinary-buy-now-seller';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};

export async function POST(request:Request){
  let config:ReturnType<typeof ordinaryConfig>;
  try{config=ordinaryConfig();}catch{return new Response(null,{status:404,headers});}
  const secret=process.env.ORDINARY_BUY_NOW_CONNECT_WEBHOOK_SECRET?.trim();
  const separate=process.env.ORDINARY_BUY_NOW_CHECKOUT_WEBHOOK_SECRET?.trim();
  if(new URL(request.url).origin!==config.origin||!/^whsec_[a-zA-Z0-9_=-]{16,}$/.test(secret??'')||
    !separate||separate===secret||[
      process.env.STRIPE_CONNECT_WEBHOOK_SECRET,process.env.STRIPE_WEBHOOK_SECRET,
      process.env.STRIPE_LIVE_CHECKOUT_WEBHOOK_SECRET,process.env.STRIPE_LIVE_CONNECT_WEBHOOK_SECRET,
    ].some(prior=>prior?.trim()===secret))return new Response(null,{status:404,headers});

  const signature=request.headers.get('stripe-signature');
  if(!signature)return new Response(null,{status:400,headers});
  const raw=await readLimitedCarrierBody(request,512*1024);
  if(!raw)return new Response(null,{status:413,headers});
  let event;
  try{
    // The field only selects the signature parser; neither path trusts it unsigned.
    const payload=JSON.parse(raw.toString('utf8'));
    event=payload?.object==='v2.core.event'
      ?verifyOrdinaryV2ConnectEvent(config.stripe,raw,signature,secret!,config.livemode,config.platformId)
      :verifyOrdinaryConnectEvent(config.stripe.webhooks,raw,signature,secret!,config.livemode,config.platformId);
  }
  catch{return new Response(null,{status:400,headers});}
  if(event.kind==='ignore')return Response.json({received:true},{headers});

  try{
    const binding=await findOrdinarySellerByAccount(event.accountId,config.livemode);
    if(binding){
      const {stripe}=await ordinaryRuntime();
      await reconcileOrdinarySeller(binding,stripe);
    }
    return Response.json({received:true},{headers});
  }catch{return new Response(null,{status:503,headers});}
}
