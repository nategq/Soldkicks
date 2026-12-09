import Link from 'next/link';
import {admin} from '@/lib/server';
import {readMultiSellerSandboxBrowserScope} from '@/lib/soldkicks-multi-seller-auction-sandbox-browser.mjs';
import {hostedMultiSellerSandboxBrowser} from '@/lib/soldkicks-multi-seller-auction-sandbox-browser-runtime';
import SetupAuctionCard from './SetupAuctionCard';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type Seat={roomId:string;roundId:string;cardReady:boolean;shippingReady:boolean};
type Actor={id:string;email_confirmed_at?:string|null;is_anonymous?:boolean};
async function setupSeats(user:Actor):Promise<Seat[]>{
  const scope=readMultiSellerSandboxBrowserScope(process.env);
  if(!scope||process.env.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER_PAYMENTS!=='rehearsal'||
    !user.email_confirmed_at||user.is_anonymous||!uuid.test(user.id))return [];
  try {
    const {data,error}=await admin().rpc('soldkicks_auction_multi_test_buyer_payment_rooms',{
      p_actor:user.id,p_platform:scope.platform,p_origin:scope.origin,
    });
    if(error||!Array.isArray(data)||data.length>4)return [];
    const rooms=hostedMultiSellerSandboxBrowser();
    const candidates=await Promise.all(data.map(async (entry)=>{
      if(typeof entry?.room_id!=='string'||!uuid.test(entry.room_id))return null;
      const view=await rooms.view(entry.room_id);
      if(!view||view.role!=='buyer'||view.state!=='preparing'||!view.canBid||!view.payments||
         !('roundId' in view)||typeof view.roundId!=='string'||!uuid.test(view.roundId))return null;
      return {roomId:view.roomId,roundId:view.roundId,
        cardReady:'cardReady' in view&&view.cardReady===true,
        shippingReady:'shippingReady' in view&&view.shippingReady===true};
    }));
    return candidates.filter((seat):seat is Seat=>seat!==null);
  }catch{return [];}
}
export default async function BuyerDashboardPayment({user}:{user:Actor}){
  const seats=await setupSeats(user);
  return <section aria-labelledby="buyer-payment-setup" className="rounded-xl border border-[#006BB6]/60 bg-[#0c111b] px-3 py-2.5 sm:px-4">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h2 id="buyer-payment-setup" className="text-base font-bold">Payment setup</h2>
      {seats.length===0&&<Link href="/live-rooms" className="min-h-11 content-center text-sm font-semibold text-[#94d3ff] underline">Find a live room</Link>}
    </div>
    {seats.length>0?<div className="space-y-2">
      <p className="muted text-sm">Add a test card before bidding. Stripe handles card details; setup does not charge you.</p>
      {seats.map((seat,index)=><SetupAuctionCard key={seat.roundId} seat={seat} label={seats.length>1?'Test auction '+(index+1):undefined}/>)}
    </div>:<p className="muted text-sm">Add your card in Stripe Checkout when you buy. For an auction, finish card and shipping setup in its room before bidding.</p>}
  </section>;
}
