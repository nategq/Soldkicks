// Trusted server composition for the dedicated rehearsal only. SQL runtime
// proof, verified identity and distinct Stripe Sandbox adapters are mandatory.
import {buildDirectAuctionBrowserEntry} from './soldkicks-direct-auction-browser-entry.mjs';
import {readDirectAuctionView} from './soldkicks-direct-auction-panel-contract.mjs';

const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const account=x=>typeof x==='string'&&/^acct_[A-Za-z0-9]{8,}$/.test(x);
const hostActions=new Set(['open_broadcast','prepare','start','cancel','end_broadcast','status']);
const buyerActions=new Set(['setup','verify','shipping','bid']);

export function buildAuctionPreviewBrowser({scope,serviceRpc,viewVerifiedSession,proveDatabaseScope,adapters}={}){
  if(scope?.mode!=='hosted-sandbox'||!id(scope.hostId)||!account(scope.sellerAccountId)||!account(scope.platformAccountId)||
     scope.sellerAccountId===scope.platformAccountId||!Array.isArray(scope.buyerIds)||scope.buyerIds.length!==2||
     !scope.buyerIds.every(id)||new Set([scope.hostId,...scope.buyerIds]).size!==3||
     adapters?.mode!=='hosted-sandbox'||adapters?.sellerAccountId!==scope.sellerAccountId||
     ![serviceRpc,viewVerifiedSession,proveDatabaseScope,adapters.checkRoomAccess,adapters.host,adapters.bid,
       adapters.setup,adapters.verify].every(fn=>typeof fn==='function'))return buildDirectAuctionBrowserEntry(undefined);

  // Construct per-request ports. The authoritative snapshot and actor are not
  // shared between requests or exported to the browser. Mutations still must
  // repeat checks under the exact room/round lock in the backing RPC.
  return async request=>{
    let actorId=null, scopeProven=false, projection=null;
    const scopeParams=roomId=>({p_room:roomId,p_actor:actorId,p_host:scope.hostId,p_account:scope.sellerAccountId});
    const ctx=()=>({actorId,hostId:scope.hostId,sellerAccountId:scope.sellerAccountId});
    const getView=async roomId=>{
      if(projection?.roomId===roomId)return projection;
      const x=await serviceRpc('soldkicks_auction_preview_read_actor_view',scopeParams(roomId));
      if(!readDirectAuctionView(x,roomId))return null;
      projection=x;return x;
    };
    return buildDirectAuctionBrowserEntry({
      mode:'hosted-sandbox',origin:scope.origin,
      async viewer(){
        const v=await viewVerifiedSession();
        if(!v||v.emailVerified!==true||!(v.id===scope.hostId||scope.buyerIds.includes(v.id)))return null;
        actorId=v.id;
        return {id:actorId,emailVerified:true};
      },
      async authorize(a){
        if(a.actorId!==actorId||!id(a.roomId))return false;
        const host=actorId===scope.hostId;
        if((hostActions.has(a.action)&&!host)||(buyerActions.has(a.action)&&host))return false;
        if(!scopeProven){
          const proof=await proveDatabaseScope();
          if(proof?.state!=='sandbox_verified'||proof?.databaseRef!=='uorfkmptxsgwdkezacyc')return false;
          scopeProven=true;
        }
        if(await adapters.checkRoomAccess({...ctx(),roomId:a.roomId,action:a.action})!==true)return false;
        if(a.action==='view')return (await getView(a.roomId))!==null;
        if(a.roundId){
          const x=await getView(a.roomId);
          if(x?.roundId!==a.roundId)return false;
          if(a.action==='bid')return x.canBid===true&&x.readyToBid===true;
          if(a.action==='shipping')return x.state==='preparing'&&x.canBid===true&&x.cardReady===true;
          if(['setup','verify'].includes(a.action))return x.state==='preparing'&&x.canBid===true;
        }
        return true;
      },
      view:({roomId})=>getView(roomId),
      host:(action,b)=>adapters.host({action,...b,...ctx()}),
      bid:b=>adapters.bid({...b,...ctx()}),
      buyerSetup:{
        start:b=>adapters.setup({...b,...ctx()}),
        verify:b=>adapters.verify({...b,...ctx()}),
      },
      async shipping(b){
        const p=await serviceRpc('soldkicks_auction_preview_save_actor_shipping',
          {...scopeParams(b.roomId),p_round:b.roundId,p_address:b.address});
        return p===true;
      },
    })(request);
  };
}
