import {notFound} from 'next/navigation';
import {VariantSandboxCheckout} from './variant-sandbox-checkout';

export default async function OfficialVariantSandboxPage({searchParams}:{
  searchParams:Promise<{order?:string}>;
}){
  if(process.env.VERCEL_ENV!=='preview'||!['soldkicks-category-preview','soldkicks-official-auctions-sandbox-foundation'].includes(process.env.VERCEL_GIT_COMMIT_REF??'')||
    process.env.OFFICIAL_AUCTION_SANDBOX!=='enabled')notFound();
  const {order}=await searchParams;
  return <main className="mx-auto max-w-lg space-y-5 px-4 py-8">
    <h1 className="text-2xl font-bold">Official Drops: Sandbox Checkout</h1>
    <p>Quality assurance only. Enter only fixture details and Stripe Sandbox test cards, never real payment or personal information.</p>
    <VariantSandboxCheckout initialOrder={order??''}/>
  </main>;
}
