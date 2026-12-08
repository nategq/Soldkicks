import {admin,viewer} from '@/lib/server';
import {buildAuctionPreviewBrowser} from './soldkicks-direct-auction-preview-browser.mjs';
import {isAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';

type Scope={mode:'hosted-sandbox';origin:string;hostId:string;buyerIds:readonly string[];sellerAccountId:string;platformAccountId:string};
type ActorRoom={actorId:string;hostId:string;sellerAccountId:string;roomId:string};
type Round=ActorRoom&{roundId:string};
type Adapters={
  mode:'hosted-sandbox';sellerAccountId:string;
  checkRoomAccess:(a:ActorRoom&{action:string})=>Promise<boolean>;
  host:(a:ActorRoom&{action:string;roundId?:string;listingId?:string;openingBidCents?:number})=>Promise<unknown>;
  bid:(a:Round&{bidId:string;amountCents:number})=>Promise<unknown>;
  setup:(a:Round&{consentVersion:string})=>Promise<unknown>;
  verify:(a:Round)=>Promise<unknown>;
};

// Forward only the separate dedicated Preview RPC capability. Do not install
// this handler until the published test schema and provider adapters are proven.
export function createNextAuctionPreviewBrowser(scope:Scope,adapters:Adapters){
  const disabled=buildAuctionPreviewBrowser();
  if(!isAuctionPreviewScope(scope)||process.env.VERCEL_ENV!=='preview'||process.env.STRIPE_MODE!=='test'||
     process.env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co'||
     scope?.origin!=='https://'+process.env.VERCEL_URL)return disabled;
  async function serviceRpc(name:string,args:Record<string,unknown>){
    if(!['soldkicks_auction_preview_assert_scope','soldkicks_auction_preview_read_actor_view',
      'soldkicks_auction_preview_save_actor_shipping'].includes(name))throw Error('Unexpected Preview auction operation');
    const {data,error}=await admin().rpc(name,args);
    if(error)throw Error('Preview auction database unavailable');
    return data;
  }
  return buildAuctionPreviewBrowser({scope,adapters,serviceRpc,
    async viewVerifiedSession(){
      const user=await viewer();
      return user&&!user.is_anonymous&&(user.id===scope.hostId||scope.buyerIds.includes(user.id))
        ?{id:user.id,emailVerified:Boolean(user.email_confirmed_at)}:null;
    },
    proveDatabaseScope:()=>serviceRpc('soldkicks_auction_preview_assert_scope',{
      p_host:scope.hostId,p_account:scope.sellerAccountId,p_buyers:scope.buyerIds,
    }),
  });
}
