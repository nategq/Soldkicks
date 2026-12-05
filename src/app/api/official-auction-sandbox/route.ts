import {timingSafeEqual} from 'node:crypto';
import Stripe from 'stripe';
import {z} from 'zod';
import {account,admin,endpoint,RequestError,requireMarketplaceAccess,viewer} from '@/lib/server';
import {isolatedOfficialAuctionSandbox,isSyntheticAuctionIdentity} from '@/lib/official-auction-sandbox-environment';
import {officialPreviewStripe,retrieveOfficialAuctionCard,startOfficialAuctionCardSetup} from '@/lib/official-auction-sandbox-checkout';
import {officialAuctionSandboxStripe,OfficialSandboxUnverifiedHold,type OfficialSandboxAuthorization} from '@/lib/official-auction-sandbox-stripe';
import {OFFICIAL_TIMED_SANDBOX_LIMIT_MS,OFFICIAL_LIVE_SANDBOX_LIMIT_MS} from '@/lib/official-auction-sandbox-policy';

const auction=z.uuid();
const paymentIntent=z.string().regex(/^pi_[A-Za-z0-9]{3,96}$/);
const money=z.number().int().min(500).max(1_000_000);
const syntheticShipping={name:'QA Sandbox Buyer',address:{line1:'123 Test Avenue',city:'Albany',state:'NY',postal_code:'12207',country:'US'}};
const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('read'),auctionId:auction}).strict(),
  z.object({action:z.literal('open'),listingId:z.uuid(),mode:z.enum(['timed','live']),roomId:z.uuid().optional(),openingCents:money,durationSeconds:z.number().int().min(10).max(86400)}).strict(),
  z.object({action:z.literal('setup'),auctionId:auction,requestId:z.uuid()}).strict(),
  z.object({action:z.literal('bid'),auctionId:auction,bidId:z.uuid(),amountCents:money,setupSessionId:z.string().min(10).max(256),roomId:z.uuid().optional(),
    consent:z.literal(true)}).strict(),
  z.object({action:z.literal('settle'),auctionId:auction}).strict(),
  z.object({action:z.literal('reconcile'),auctionId:auction,bidId:z.uuid(),intentId:paymentIntent}).strict(),
]);

type Lot={id:string;listing_id:string;ends_at:string;mode:'timed'|'live';room_id:string|null;status:string;opening_cents:number};
type BidRow={bid_id:string;bidder_id:string;auction_id:string;amount_cents:number;stripe_customer_id:string;stripe_payment_method_id:string;
  stripe_intent_id:string|null;created_at:string;status:string;capture_before:string|null};
type Work={status:string;bid?:BidRow;winner?:BidRow|null;release?:BidRow[];pending?:BidRow[];order_id?:string};

const beginTime=(at:string)=>Date.parse(at);
function scopeFor(lot:Lot,bid:BidRow):OfficialSandboxAuthorization{
  if(lot.id!==bid.auction_id)throw new RequestError('Sandbox bid and auction do not match',409);
  return {official:true,listingId:lot.listing_id,auctionId:lot.id,authorizationId:bid.bid_id,amountCents:bid.amount_cents,
    customerId:bid.stripe_customer_id,paymentMethodId:bid.stripe_payment_method_id,closeAtMs:beginTime(lot.ends_at),
    firstAttemptAtMs:beginTime(bid.created_at)};
}

function requireSandboxAdministrator(email:string){
  const allowed=process.env.OFFICIAL_AUCTION_SANDBOX_ADMIN_EMAIL?.trim().toLowerCase();
  if(!allowed||email!==allowed)throw new RequestError('Sandbox administrator required',403);
}

type ServiceDb=ReturnType<typeof admin>;
function makeSandboxRpc(client:ServiceDb){
  async function rpc<T>(name:string,params:Record<string,unknown>):Promise<T>{
    const {data,error}=await client.rpc(name,params);
    if(error?.code==='P0001')throw new RequestError(error.message,409);
    if(error||data===null)throw new RequestError('Sandbox auction operation could not be verified',503);
    return data as T;
  }
  return rpc;
}
type SandboxRpc=ReturnType<typeof makeSandboxRpc>;
function lotWorker(lot:Lot,rpc:SandboxRpc){
  const processor=officialAuctionSandboxStripe(process.env,key=>new Stripe(key,{timeout:12_000,maxNetworkRetries:1}));
  async function recordVerifiedHold(bid:BidRow,intentId:string,captureBeforeMs:number|null){
    return rpc<Work>('accept_official_preview_bid',{p_auction_id:lot.id,p_bid_id:bid.bid_id,p_intent_id:intentId,
      p_amount_cents:bid.amount_cents,p_capture_before:captureBeforeMs===null?null:new Date(captureBeforeMs).toISOString()});
  }
  async function releaseWork(work:Work){
    let remaining=0;
    for(const item of work.release??[]){
      if(!item.stripe_intent_id){remaining++;continue;}
      try{
        const canceled=await processor.cancel(scopeFor(lot,item),item.stripe_intent_id);
        await rpc('release_official_preview_bid',{p_auction_id:lot.id,p_bid_id:item.bid_id,p_intent_id:canceled.intentId});
      }catch{remaining++;}
    }
    return remaining;
  }
  async function settle(){
    const plan=await rpc<Work>('close_official_preview_auction',{p_auction_id:lot.id});
    const releasePending=await releaseWork(plan);
    // A previously canceled winner is deliberately no longer returned in
    // capture work. Expire only once the database verifies all holds released.
    if((plan.status==='no_winner'||(plan.status==='capture_pending'&&!plan.winner))&&releasePending===0){
      const expired=await rpc<Work>('expire_official_preview_auction',{p_auction_id:lot.id});
      return {status:expired.status,releasePending};
    }
    if(plan.status!=='capture_pending'||!plan.winner?.stripe_intent_id){
      return {status:plan.status,orderId:plan.order_id??undefined,releasePending,pending:plan.pending?.length??0};
    }
    // Claiming the winner is the DB's responsibility. Retries use the same
    // processor idempotency key and same order; no alternate buyer is charged.
    const winner=plan.winner;
    const winnerIntentId=winner.stripe_intent_id;
    if(!winnerIntentId)throw new RequestError('Missing bound test authorization',503);
    const scope=scopeFor(lot,winner);
    const finalize=(intentId:string,cents:number)=>rpc<Work>('finalize_official_preview_auction',{
      p_auction_id:lot.id,p_bid_id:winner.bid_id,p_intent_id:intentId,p_received_cents:cents,
    });
    try{
      const capture=await processor.capture(scope,winnerIntentId);
      const order=await finalize(capture.intentId,capture.amountCents);
      return {status:order.status,orderId:order.order_id,releasePending};
    }catch{
      try{
        const reply=await processor.inspect(scope,winnerIntentId);
        if(reply.status==='succeeded'){
          const order=await finalize(reply.intentId,reply.amountCents);
          return {status:order.status,orderId:order.order_id,releasePending};
        }
        if(reply.status==='canceled'){
          await rpc('release_official_preview_bid',{p_auction_id:lot.id,p_bid_id:winner.bid_id,p_intent_id:reply.intentId});
          if(releasePending===0){
            const expired=await rpc<Work>('expire_official_preview_auction',{p_auction_id:lot.id});
            return {status:expired.status,releasePending};
          }
        }
      }catch{/* Keep the lot and authorization pinned if Stripe or DB evidence is inconclusive. */}
      return {status:'capture_pending',releasePending,message:'Test winner needs reconciliation; stock stays reserved.'};
    }
  }
  return {processor,recordVerifiedHold,releaseWork,settle};
}

function authorizedWorker(request:Request,secret:string|undefined){
  if(!secret||secret.length<32)return false;
  const supplied=Buffer.from(request.headers.get('authorization')??'');
  const expected=Buffer.from('Bearer '+secret);
  return supplied.length===expected.length&&timingSafeEqual(supplied,expected);
}

async function sweep(request:Request,listingIds:string[]){
  if(!authorizedWorker(request,process.env.OFFICIAL_AUCTION_SANDBOX_WORKER_KEY)){
    return Response.json({error:'Official Auction Sandbox worker not authorized'},{status:403});
  }
  const client=admin();
  const due=await client.from('official_preview_auctions').select('id,listing_id,ends_at,mode,room_id,status,opening_cents')
    .in('listing_id',listingIds).lte('ends_at',new Date().toISOString()).not('status','in','(captured,expired)').order('ends_at').limit(8);
  const releases=await client.from('official_preview_bids').select('auction_id').eq('status','releasing').order('created_at').limit(8);
  if(due.error||releases.error)return Response.json({error:'Test auction work could not be loaded'},{status:503});
  const lots=new Map((due.data??[]).map(row=>[row.id,row as Lot]));
  const missing=[...new Set((releases.data??[]).map(row=>row.auction_id as string))].filter(id=>!lots.has(id));
  if(missing.length){
    const extra=await client.from('official_preview_auctions').select('id,listing_id,ends_at,mode,room_id,status,opening_cents').in('id',missing).in('listing_id',listingIds);
    if(extra.error)return Response.json({error:'Test release work could not be loaded'},{status:503});
    for(const row of extra.data??[])lots.set(row.id,row as Lot);
  }
  const rpc=makeSandboxRpc(client);
  let checked=0,deferred=0;
  for(const lot of lots.values()){
    if(!listingIds.includes(lot.listing_id))continue;
    try{
      const result=await lotWorker(lot,rpc).settle();
      checked++;
      if(result.releasePending>0||result.status==='closing'||result.status==='capture_pending')deferred++;
    }catch{deferred++;}
  }
  return Response.json({checked,deferred});
}

const dispatch=endpoint(async request=>{
  const returnOrigin=new URL(request.url).origin;
  const config=isolatedOfficialAuctionSandbox(process.env,returnOrigin);
  if(!config)throw new RequestError('Official Auction Sandbox is disabled',404);
  const input=action.parse(await request.json());
  const user=await viewer();
  const email=user?.email?.toLowerCase();
  if(!email||!user?.email_confirmed_at||!isSyntheticAuctionIdentity(email))throw new RequestError('Sandbox QA account required',403);
  const profile=await account();
  await requireMarketplaceAccess(profile.id,input.action==='bid');
  const client=admin();
  const rpc=makeSandboxRpc(client);
  if(input.action==='open'){
    requireSandboxAdministrator(email);
    if(!config.listingIds.includes(input.listingId.toLowerCase()))throw new RequestError('Use an approved synthetic inventory fixture',404);
    const duration=input.durationSeconds*1000;
    const limit=input.mode==='live'?OFFICIAL_LIVE_SANDBOX_LIMIT_MS:OFFICIAL_TIMED_SANDBOX_LIMIT_MS;
    if(duration>limit||Boolean(input.roomId)!==(input.mode==='live'))throw new RequestError('Choose a valid Sandbox time and room',400);
    return rpc('create_official_preview_auction',{p_listing_id:input.listingId,p_admin_id:profile.id,p_mode:input.mode,
      p_room_id:input.roomId??null,p_ends_at:new Date(Date.now()+duration).toISOString(),p_opening_cents:input.openingCents});
  }
  const {data,error}=await client.from('official_preview_auctions').select('id,listing_id,ends_at,mode,room_id,status,opening_cents')
    .eq('id',input.auctionId).maybeSingle();
  if(error||!data||!config.listingIds.includes(data.listing_id))throw new RequestError('Sandbox auction not found',404);
  const lot=data as Lot;
  if(input.action==='read'){
    const high=await client.from('official_preview_bids').select('amount_cents').eq('auction_id',lot.id)
      .not('accepted_at','is',null).order('amount_cents',{ascending:false}).limit(1).maybeSingle();
    if(high.error)throw new RequestError('Sandbox auction price unavailable',503);
    return {auctionId:lot.id,mode:lot.mode,roomId:lot.room_id,status:lot.status,endsAt:lot.ends_at,openingCents:lot.opening_cents,
      nextBidCents:high.data?high.data.amount_cents+500:lot.opening_cents};
  }
  if(input.action==='setup'){
    if(lot.status!=='open'||Date.now()>=beginTime(lot.ends_at))throw new RequestError('This Sandbox auction has closed',409);
    const stripe=await officialPreviewStripe(config.stripeKey,config.stripeAccount);
    return {url:await startOfficialAuctionCardSetup(stripe,profile.id,input.requestId,lot.id,returnOrigin)};
  }
  const {processor,recordVerifiedHold,releaseWork,settle}=lotWorker(lot,rpc);
  if(input.action==='bid'){
    if((input.roomId??null)!==lot.room_id)throw new RequestError('Use the matching Sandbox live room',409);
    const stripe=await officialPreviewStripe(config.stripeKey,config.stripeAccount);
    const card=await retrieveOfficialAuctionCard(stripe,profile.id,lot.id,input.setupSessionId);
    const work=await rpc<Work>('begin_official_preview_bid',{p_auction_id:lot.id,p_bidder_id:profile.id,p_bid_id:input.bidId,
      p_amount_cents:input.amountCents,p_shipping:syntheticShipping,p_customer_id:card.customerId,p_payment_method_id:card.paymentMethodId});
    if(!work.bid)throw new RequestError('Sandbox bid not available',409);
    if(work.status!=='pending')return {status:work.status,releasePending:await releaseWork(work)};
    try{
      const hold=await processor.authorize(scopeFor(lot,work.bid));
      const accepted=await recordVerifiedHold(work.bid,hold.intentId,hold.captureBeforeMs);
      return {status:accepted.status,releasePending:await releaseWork(accepted)};
    }catch(err){
      // Only an authenticated Stripe error can reveal a candidate intent, and
      // cancel() will separately verify the immutable details before touching it.
      const intentId=err instanceof OfficialSandboxUnverifiedHold?err.intentId:
        err instanceof Stripe.errors.StripeCardError
          ?(err.raw as {payment_intent?:string|{id?:string}}).payment_intent
          :null;
      const id=typeof intentId==='string'?intentId:intentId?.id;
      if(!id||!paymentIntent.safeParse(id).success)
        return {status:'pending',message:'Test authorization result unknown; reservation held for reconciliation.'};
      // Validate/cancel before marking any declined or late hold in the ledger.
      try{
        await processor.cancel(scopeFor(lot,work.bid),id);
        const losing=await recordVerifiedHold(work.bid,id,null);
        return {status:'not_accepted',releasePending:await releaseWork(losing)};
      }catch{
        return {status:'pending',message:'Test authorization needs reconciliation; reservation held.'};
      }
    }
  }
  requireSandboxAdministrator(email);
  if(input.action==='reconcile'){
    const {data:bid,error:lookup}=await client.from('official_preview_bids').select('*')
      .eq('auction_id',lot.id).eq('bid_id',input.bidId).maybeSingle();
    if(lookup||!bid)throw new RequestError('Sandbox bid not found',404);
    const pending=bid as BidRow;
    if(pending.status!=='pending')throw new RequestError('Only an unresolved test authorization can be reconciled',409);
    try{
      const receipt=await processor.inspect(scopeFor(lot,pending),input.intentId);
      if(receipt.status==='succeeded')return {status:'pending',message:'Unexpected capture; reconcile manually before releasing stock.'};
      const resolved=await recordVerifiedHold(pending,receipt.intentId,receipt.status==='requires_capture'?receipt.captureBeforeMs:null);
      return {status:resolved.status,releasePending:await releaseWork(resolved)};
    }catch{
      // Ambiguous results do not authorize unbinding an intent or restocking.
      return {status:'pending',message:'Stripe evidence did not match this test reservation.'};
    }
  }
  return settle();
});

export async function POST(request:Request){
  // Disable at the first boundary, before auth or production DB access.
  const config=isolatedOfficialAuctionSandbox(process.env,new URL(request.url).origin);
  if(!config){
    return Response.json({error:'Official Auction Sandbox is disabled'},{status:404});
  }
  if(new URL(request.url).searchParams.get('worker')==='1')return sweep(request,config.listingIds);
  return dispatch(request);
}
