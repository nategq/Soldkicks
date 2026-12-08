import Stripe from 'stripe';
import {admin,requireMarketplaceAccess,video,viewer} from '@/lib/server';
import {buildDirectAuctionBrowserEntry} from './soldkicks-direct-auction-browser-entry.mjs';
import {buildLiveAuctionBrowser} from './soldkicks-live-direct-auction-browser.mjs';
import {readLiveAuctionBrowserScope,readLiveAuctionIdentityFence} from './soldkicks-live-direct-auction-browser-scope.mjs';
import {buildLiveAuctionBuyerStripeProvider} from './soldkicks-direct-auction-preview-provider.mjs';

const allowed=new Set([
  'assert_pilot_browser_ready','pilot_admission_open','prepare_pilot_room','list_pilot_lots','get_pilot_host_room','queue_pilot_inventory','is_pilot_room','pilot_host','enroll_pilot_buyer',
  'read_actor_view','save_actor_shipping','get_buyer_setup','reserve_buyer_setup','bind_buyer_setup','mark_buyer_setup_ready',
  'read_bid_retry','read_exact_room_round','reserve_entry','bind_entry_hold_intent','record_released_entry','write_verified_bid',
]);
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const noRoom=()=>Response.json({state:'unavailable'},{status:404,headers:{'Cache-Control':'private, no-store'}});
async function rpc(name:string,args:Record<string,unknown>){
  if(!readLiveAuctionBrowserScope()||!name.startsWith('soldkicks_auction_')||!allowed.has(name.slice('soldkicks_auction_'.length)))
    throw Error('Auction pilot unavailable');
  const {data,error}=await admin().rpc(name,args);
  if(error)throw Error('Auction pilot database unavailable');
  return data;
}
function gate(scope:NonNullable<ReturnType<typeof readLiveAuctionBrowserScope>>){
  return rpc('soldkicks_auction_assert_pilot_browser_ready',{p_host:scope.hostId,p_account:scope.sellerAccountId});
}
async function lookupCanonicalPilotRoom(roomId:string,identity:NonNullable<ReturnType<typeof readLiveAuctionIdentityFence>>){
  const {data,error}=await admin().rpc('soldkicks_auction_is_pilot_room',{
    p_room:roomId,p_host:identity.hostId,p_account:identity.sellerAccountId,
  });
  if(error)throw Error('Auction pilot room unavailable');
  return data;
}
export async function isLivePilotAuctionRoom(roomId:string){
  const identity=readLiveAuctionIdentityFence();
  if(!identity||!uuid.test(roomId))return false;
  try{return await lookupCanonicalPilotRoom(roomId,identity)===true;}catch{return false;}
}
export function hostedLiveAuctionBrowser(){
  const scope=readLiveAuctionBrowserScope();
  if(!scope||typeof scope.stripeKey!=='string')return buildDirectAuctionBrowserEntry(undefined);
  const provider=buildLiveAuctionBuyerStripeProvider({scope,stripe:new Stripe(scope.stripeKey,{timeout:7000,maxNetworkRetries:0}),
    bindLiveHoldIntent:(input:Record<string,unknown>)=>rpc('soldkicks_auction_bind_entry_hold_intent',input),
  });
  return buildLiveAuctionBrowser({scope,provider,rpc,
    async viewVerifiedSession(){
      const u=await viewer();
      return u&&!u.is_anonymous?{id:u.id,emailVerified:Boolean(u.email_confirmed_at)}:null;
    },
    async checkTradeAccess(actorId:string){try{await requireMarketplaceAccess(actorId,true);return true;}catch{return false;}},
    async assertLiveReady(action:string){
      if(await gate(scope)!==true)return false;
      if(['open_broadcast','prepare','start','enroll','setup','bid'].includes(action)&&
        await rpc('soldkicks_auction_pilot_admission_open',{p_host:scope.hostId,p_account:scope.sellerAccountId})!==true)
        return false;
      if(['open_broadcast','prepare','start'].includes(action))return provider.requireSeller();
      return true;
    },
    async runHost(operation:string,p:Record<string,unknown>){
      const roomId=p.p_room;
      if(typeof roomId!=='string'||!uuid.test(roomId)||await isLivePilotAuctionRoom(roomId)!==true)
        return {state:'unavailable'};
      if(operation==='open_broadcast'){
        // Resolve only the call prepared server-side for this exact pilot room.
        const call=video().video.call('livestream',roomId);
        const snapshot=await call.get();
        if(snapshot.call?.cid!=='livestream:'+roomId||snapshot.call.ended_at||snapshot.call.created_by?.id!==scope.hostId)return {state:'unavailable'};
        const changed=snapshot.call.backstage;
        if(changed)await call.goLive();
        try{
          const r=await rpc('soldkicks_auction_pilot_host',p);
          if(r?.state==='live')return r;
        }catch{return {state:'review'};} // Ambiguous DB result is never compensated blindly.
        if(changed)await call.end();
        return {state:'unavailable'};
      }
      const result=await rpc('soldkicks_auction_pilot_host',p);
      if(operation==='end_broadcast'&&result?.state==='ended')
        await video().video.call('livestream',roomId).end();
      return result;
    },
  });
}

export async function prepareHostedLivePilotRoom(request:Request){
  const scope=readLiveAuctionBrowserScope();
  if(!scope||typeof scope.stripeKey!=='string'||request.method!=='POST'||
    new URL(request.url).origin!==scope.origin||request.headers.get('origin')!==scope.origin||
    ![null,'same-origin'].includes(request.headers.get('sec-fetch-site'))||
    !/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??''))return noRoom();
  try{
    const user=await viewer();
    if(!user?.email_confirmed_at||user.is_anonymous||user.id!==scope.hostId||await gate(scope)!==true)return noRoom();
    const reader=request.body?.getReader();if(!reader)return noRoom();
    let n=0,raw='';const decoder=new TextDecoder('utf-8',{fatal:true});
    try{
      for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;
        if(n>512){await reader.cancel();return noRoom();}raw+=decoder.decode(value,{stream:true});}
    }finally{reader.releaseLock();}
    const body=JSON.parse(raw+decoder.decode()),title=typeof body?.title==='string'?body.title.trim():'';
    if(!body||Object.keys(body).join(',')!=='title'||!title||title.length>100||/[\x00-\x1f\x7f]/.test(title))return noRoom();
    await requireMarketplaceAccess(user.id,true);
    const provider=buildLiveAuctionBuyerStripeProvider({scope,stripe:new Stripe(scope.stripeKey,{timeout:7000,maxNetworkRetries:0}),bindLiveHoldIntent:undefined});
    if(!await provider.requireSeller())return noRoom();
    const r=await rpc('soldkicks_auction_prepare_pilot_room',{p_seller:user.id,p_account:scope.sellerAccountId,p_title:title});
    if(!uuid.test(r?.roomId??'')||!['preparing','live'].includes(r.state))return noRoom();
    const stream=video();
    await stream.upsertUsers([{id:user.id}]);
    const c=await stream.video.call('livestream',r.roomId).getOrCreate({data:{created_by_id:user.id}});
    if(c.call?.cid!=='livestream:'+r.roomId||c.call.created_by?.id!==scope.hostId||c.call.ended_at)return noRoom();
    return Response.json({roomId:r.roomId,state:r.state},{headers:{'Cache-Control':'private, no-store'}});
  }catch{return noRoom();}
}

async function pilotQueueRole(user:SignedPilotUser,delegated:boolean){
  const scope=readLiveAuctionBrowserScope();
  if(!scope||typeof scope.stripeKey!=='string'||user?.id!==(delegated?scope.hostId:scope.merchantProfileId)||
    user.is_anonymous||!user.email_confirmed_at)return null;
  try{
    if(await gate(scope)!==true)return null;
    await requireMarketplaceAccess(user.id,true);
    const provider=buildLiveAuctionBuyerStripeProvider({scope,stripe:new Stripe(scope.stripeKey,{timeout:7000,maxNetworkRetries:0}),bindLiveHoldIntent:undefined});
    return await provider.requireSeller()?{scope,actorId:user.id}:null;
  }catch{return null;}
}
export async function approvedPilotCanQueue(user:SignedPilotUser){
  return Boolean(await pilotQueueRole(user,false));
}
export async function approvedHostCanQueueForPilot(user:SignedPilotUser){
  return Boolean(await pilotQueueRole(user,true));
}
export async function queueHostInventoryForPilot(user:SignedPilotUser,item:Record<string,unknown>){
  const role=await pilotQueueRole(user,true);
  const fields='authenticity_attested,box_status,brand,condition,description,footwear_category,footwear_sizing,main_color,model_name,photos,price_cents,retail_price_cents,size_system,style_code_sku,us_size';
  if(!role||Object.keys(item).sort().join(',')!==fields||item.authenticity_attested!==true||item.retail_price_cents!==null||
     !Array.isArray(item.photos)||item.photos.some(p=>typeof p!=='string'||!p.startsWith(role.actorId+'/')))return null;
  const id=await rpc('soldkicks_auction_queue_pilot_inventory',{
    p_host:role.actorId,p_account:role.scope.sellerAccountId,p_item:item,
  });
  return typeof id==='string'&&uuid.test(id)?id:null;
}

type SignedPilotUser={id:string;email_confirmed_at?:string|null;is_anonymous?:boolean}|null;
export async function readHostedLivePilotHostWorkspace(user:SignedPilotUser){
  const scope=readLiveAuctionBrowserScope();
  if(!scope||user?.id!==scope.hostId||!user.email_confirmed_at||user.is_anonymous)return null;
  if(await gate(scope)!==true)return null;
  const p={p_host:user.id,p_account:scope.sellerAccountId};
  const [room,items]=await Promise.all([
    rpc('soldkicks_auction_get_pilot_host_room',p),
    rpc('soldkicks_auction_list_pilot_lots',p),
  ]);
  if(!Array.isArray(items))return null;
  const current=room&&uuid.test(room.id??'')&&typeof room.title==='string'&&['preparing','live'].includes(room.status)
    ?{id:room.id,title:room.title,status:room.status}:null;
  const lots=items.filter(it=>it&&uuid.test(it.id??'')&&Number.isInteger(it.price_cents)&&it.price_cents>=500&&it.price_cents<=1000000)
    .map(it=>({id:it.id,label:[it.brand,it.model_name].filter(x=>typeof x==='string').join(' ')||'Queued sneaker',cents:it.price_cents}));
  return {room:current,lots};
}

// tri-state: an authorized host can publish in a canonical pilot room; the
// merchant (and all other users) cannot reuse owner/token authority there.
// If SQL is unavailable while configured, fail closed for both pilot identities.
export async function isCanonicalPaidAuctionRoom(roomId:string){
  if(process.env.VERCEL_ENV!=='production'||
    process.env.NEXT_PUBLIC_SUPABASE_URL!=='https://aloahvgxogdhyflipppr.supabase.co')return false;
  if(!uuid.test(roomId))return null;
  try{
    const {data,error}=await admin().rpc('soldkicks_auction_is_canonical_paid_room',{p_room:roomId});
    return error||typeof data!=='boolean'?null:data;
  }catch{return null;}
}

export async function readHostedLivePilotCameraRole(roomId:string,user:SignedPilotUser){
  const canonical=await isCanonicalPaidAuctionRoom(roomId);
  if(canonical===false)return 'legacy';
  const scope=readLiveAuctionBrowserScope();
  if(canonical!==true||!scope||user?.id!==scope.hostId||!user.email_confirmed_at||user.is_anonymous)return 'denied';
  try{
    if(await lookupCanonicalPilotRoom(roomId,scope)!==true||await gate(scope)!==true)return 'denied';
    const {data,error}=await admin().from('live_streams').select('id').eq('id',roomId)
      .eq('seller_id',scope.merchantProfileId).in('status',['preparing','live']).is('moderation_ended_at',null).maybeSingle();
    return !error&&data?.id===roomId?'pilot_host':'denied';
  }catch{return 'denied';}
}

export async function legacyLiveRoomMutationAllowed(roomId:string){
  return await isCanonicalPaidAuctionRoom(roomId)===false;
}
