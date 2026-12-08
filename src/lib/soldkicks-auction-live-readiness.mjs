import {createHash,timingSafeEqual} from 'node:crypto';
import {approvedWorkerSeller,productionConnectPlatform} from './soldkicks-auction-worker-http.mjs';

const target='acct_1Uk6uMQ6vSdwFPCm', origin='https://soldkicks.com',path='/api/internal/auction-live-verify';
const productionDb='https://aloahvgxogdhyflipppr.supabase.co';
const reply=(status,state)=>Response.json({state},{status,headers:{'Cache-Control':'private, no-store'}});
const hash=x=>createHash('sha256').update(x).digest();
const terminalTypes=new Set(['payment_intent.succeeded','payment_intent.canceled']);

function verifyScope(env){
  const binding=approvedWorkerSeller(env);
  const key=env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_READ_KEY;
  if(env.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_SUPABASE_URL!==productionDb||env.NEXT_PUBLIC_APP_URL!==origin||
    env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY!=='enabled'||
    env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved'||env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'||
    env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_MODE==='drain'||binding?.accountId!==target||
    !/^rk_live_[A-Za-z0-9]{16,}$/.test(key??'')||
    [env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_KEY,
      env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_KEY,env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY,
      env.SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY].includes(key))return null;
  return {binding,key};
}

async function boundedBody(request){
  const reader=request.body?.getReader();if(!reader)return null;
  let bytes=0;const chunks=[];
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      bytes+=value.byteLength;if(bytes>256*1024){await reader.cancel();return null;}
      chunks.push(Buffer.from(value));}
    return bytes?Buffer.concat(chunks,bytes):null;
  }finally{reader.releaseLock();}
}

export async function handleAuctionLiveReadiness(request,{env,readPilotBinding,makeStripe}){
  const scope=verifyScope(env),url=new URL(request.url);
  if(!scope||url.origin!==origin||url.pathname!==path||url.search)return reply(404,'unavailable');
  try{
    if(request.method==='GET'){
      const token=env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_TOKEN;
      if(typeof token!=='string'||token.length<32||
        [env.CRON_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WORKER_SECRET].includes(token)||
        !timingSafeEqual(hash(request.headers.get('authorization')??''),hash('Bearer '+token)))
        return reply(404,'unavailable');
      const binding=await readPilotBinding(scope.binding);
      if(binding!==scope.binding.accountId)return reply(409,'seller_binding_unverified');
      const stripe=makeStripe(scope.key),platform=await stripe.accounts.retrieve();
      if(platform?.id!==productionConnectPlatform)return reply(409,'platform_unverified');
      const seller=await stripe.accounts.retrieve(target);
      if(seller?.id!==target||seller.type!=='standard'||seller.country!=='US'||
        seller.details_submitted!==true||seller.charges_enabled!==true||seller.payouts_enabled!==true||
        seller.capabilities?.card_payments!=='active'||seller.controller?.stripe_dashboard?.type!=='full'||
        seller.controller?.fees?.payer!=='account'||seller.controller?.losses?.payments!=='stripe')
        return reply(409,'seller_capabilities_unverified');
      return reply(200,'seller_and_platform_verified_read_only');
    }
    if(request.method==='POST'){
      // Dedicated verification endpoint; never configure it as settlement.
      // Signature processing has no database or provider-account access.
      const secret=env.SOLDKICKS_DIRECT_AUCTION_LIVE_VERIFY_WEBHOOK_SECRET;
      if(!/^whsec_[A-Za-z0-9]{16,}$/.test(secret??'')||
        [env.STRIPE_WEBHOOK_SECRET,env.STRIPE_LIVE_WEBHOOK_SECRET,env.STRIPE_WEBHOOK_SECRET_LIVE,
         env.STRIPE_WEBHOOK_SIGNING_SECRET,env.SOLDKICKS_DIRECT_AUCTION_WEBHOOK_SECRET,
         env.SOLDKICKS_LIVE_DIRECT_FIXED_PRICE_WEBHOOK_SECRET].includes(secret))return reply(404,'unavailable');
      const signature=request.headers.get('stripe-signature');
      if(!signature||signature.length>4096)return reply(400,'unverified');
      const raw=await boundedBody(request);if(!raw)return reply(400,'unverified');
      let event;
      try{event=await makeStripe(scope.key).webhooks.constructEventAsync(raw,signature,secret,300);}
      catch{return reply(400,'unverified');}
      const object=event?.data?.object;
      if(event?.livemode!==true||event.account!==target||
        !/^evt_[A-Za-z0-9]+$/.test(event.id??''))return reply(400,'unverified');
      // Genuine account update verifies routing without creating a payment.
      if(event.type==='account.updated')
        return object?.object==='account'&&object.id===target
          ?reply(200,'seller_account_event_route_verified_read_only'):reply(400,'unverified');
      const intent=object;
      if(!terminalTypes.has(event.type)||intent?.object!=='payment_intent'||
        intent.livemode!==true||!/^pi_[A-Za-z0-9]+$/.test(intent.id??''))return reply(400,'unverified');
      return reply(200,'seller_event_route_verified_read_only');
    }
    return reply(404,'unavailable');
  }catch{return reply(503,'unavailable');}
}
