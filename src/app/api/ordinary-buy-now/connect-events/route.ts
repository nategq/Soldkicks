import {assertOrdinaryWebhookVerificationIsPreLaunch,ordinaryWebhookConfig,ordinaryRuntime} from '@/lib/ordinary-buy-now-runtime';
import {verifyOrdinaryConnectEvent,verifyOrdinaryV2ConnectEvent} from '@/lib/ordinary-buy-now-connect-event';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';
import {findOrdinarySellerByAccount,reconcileOrdinarySeller} from '@/lib/ordinary-buy-now-seller';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};

export async function POST(request:Request){
  let config:ReturnType<typeof ordinaryWebhookConfig>;
  try{config=ordinaryWebhookConfig();}catch{return new Response(null,{status:404,headers});}
  if(new URL(request.url).origin!==config.origin)return new Response(null,{status:404,headers});
  const secret=config.secrets.connect;

  const signature=request.headers.get('stripe-signature');
  if(!signature)return new Response(null,{status:400,headers});
  const raw=await readLimitedCarrierBody(request,512*1024);
  if(!raw)return new Response(null,{status:413,headers});
  let event;
  try{
    // The field only selects the signature parser; neither path trusts it unsigned.
    const payload=JSON.parse(raw.toString('utf8'));
    event=payload?.object==='v2.core.event'
      ?verifyOrdinaryV2ConnectEvent(config.stripe,raw,signature,secret,config.livemode,config.platformId)
      :verifyOrdinaryConnectEvent(config.stripe.webhooks,raw,signature,secret,config.livemode,config.platformId);
  }
  catch{return new Response(null,{status:400,headers});}
  if(event.kind==='ignore')return new Response(null,{status:204,headers});

  if(config.verifyOnly){
    try{await assertOrdinaryWebhookVerificationIsPreLaunch();}
    catch{return new Response(null,{status:503,headers});}
    // This status means a real signed Stripe request reached the route; it
    // deliberately does not mean a seller or payment was updated.
    return new Response(null,{status:202,headers});
  }

  try{
    const binding=await findOrdinarySellerByAccount(event.accountId,config.livemode);
    if(binding){
      const {stripe}=await ordinaryRuntime();
      await reconcileOrdinarySeller(binding,stripe);
    }
    return Response.json({received:true},{headers});
  }catch{return new Response(null,{status:503,headers});}
}
