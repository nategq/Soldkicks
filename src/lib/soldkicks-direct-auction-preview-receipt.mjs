import {readAuctionPreviewScope} from './soldkicks-direct-auction-preview-scope.mjs';
import {readDirectWinnerStripeReceipt} from './soldkicks-live-direct-auction-terminal-entry.mjs';

const id=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
const denied=()=>new Response(null,{status:404,headers});
export async function readHostedAuctionPreviewReceipt(request,{env,viewVerifiedSession,makeStripe,rpc}){
  const scope=readAuctionPreviewScope(env),url=new URL(request.url);
  if(!scope||request.method!=='GET'||url.origin!==scope.origin||
    url.pathname!=='/api/live/direct-auction/receipt'||
    [...url.searchParams.keys()].sort().join(',')!=='roomId,roundId')return denied();
  const roomId=url.searchParams.get('roomId'),roundId=url.searchParams.get('roundId');
  if(!id(roomId)||!id(roundId))return denied();
  try{
    const user=await viewVerifiedSession();
    if(!user?.emailVerified||!scope.buyerIds.includes(user.id))return denied();
    const proof=await rpc('soldkicks_auction_preview_assert_scope',{
      p_host:scope.hostId,p_account:scope.sellerAccountId,p_buyers:scope.buyerIds,
    });
    if(proof?.state!=='sandbox_verified'||proof.databaseRef!=='uorfkmptxsgwdkezacyc')return denied();
    const orderId=await rpc('soldkicks_auction_preview_read_buyer_receipt_order',{
      p_room:roomId,p_round:roundId,p_buyer:user.id,
    });
    if(!id(orderId))return denied();
    const row=await rpc('soldkicks_auction_preview_buyer_receipt_evidence',{
      p_order:orderId,p_buyer:user.id,
    });
    if(row?.sellerAccount!==scope.sellerAccountId||row.roundId!==roundId)return denied();
    const target=await readDirectWinnerStripeReceipt({previewScope:scope,stripe:makeStripe(scope.stripeKey),
      platformId:scope.platformAccountId,evidence:row,expectedAmount:row.grossCents,expectedIntent:row.intentId});
    return target?new Response(null,{status:303,headers:{...headers,Location:target}}):denied();
  }catch{return denied();}
}
