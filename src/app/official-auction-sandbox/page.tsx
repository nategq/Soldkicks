import {headers} from 'next/headers';
import {notFound,redirect} from 'next/navigation';
import {viewer} from '@/lib/server';
import {isolatedOfficialAuctionSandbox,isSyntheticAuctionIdentity} from '@/lib/official-auction-sandbox-environment';
import SandboxAuctionTools from './tools';

export const metadata={title:'Official Auction Sandbox',robots:{index:false,follow:false}};
export default async function OfficialAuctionSandboxPage({searchParams}:PageProps<'/official-auction-sandbox'>){
  const host=(await headers()).get('host');
  if(!host||!isolatedOfficialAuctionSandbox(process.env,'https://'+host))notFound();
  const user=await viewer();
  if(!user)redirect('/login?next=/official-auction-sandbox');
  if(!user.email_confirmed_at||!isSyntheticAuctionIdentity(user.email?.toLowerCase()))notFound();
  const params=await searchParams,allowed=process.env.OFFICIAL_AUCTION_SANDBOX_ADMIN_EMAIL?.trim().toLowerCase();
  return <section className="mx-auto max-w-3xl space-y-4">
    <h1>Official Auction Sandbox</h1>
    <p>Private test flow. Use synthetic details and Stripe test cards only. No public listing, live charge, payout, or supplier dispatch is sent from this page.</p>
    <SandboxAuctionTools adminMode={Boolean(allowed&&user.email_confirmed_at&&user.email?.toLowerCase()===allowed)}
      initialAuction={typeof params.auction==='string'?params.auction:''}
      setup={typeof params.setup==='string'?params.setup:''}/>
  </section>;
}
