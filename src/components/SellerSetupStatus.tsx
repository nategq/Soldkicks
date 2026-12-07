import Link from 'next/link';
import {liveSellerPilotEntryPath} from '@/lib/soldkicks-live-seller-onboarding-pilot.mjs';

export default function SellerSetupStatus({privateSetup,existingSeller}:{
  privateSetup:boolean;
  existingSeller:boolean;
}){
  return <section className="panel space-y-3" aria-label="Seller setup">
    <h2>Seller Setup</h2>
    <p className="text-sm">{existingSeller
      ?'Your existing SoldKicks seller profile is still available. Live independent checkout and payouts are not enabled.'
      :privateSetup
      ?'Your account can continue to private seller setup. You’ll finish any outstanding verification or payout steps securely on Stripe.'
      :'Stripe has approved SoldKicks to create live seller accounts and charges. Public seller setup, independent checkout, and payouts are not enabled yet.'}</p>
    {privateSetup&&<Link className="primary inline-flex min-h-11 items-center" href={liveSellerPilotEntryPath}>Complete Seller Setup</Link>}
    <p className="muted text-sm">SoldKicks Official Drops use a separate checkout.</p>
  </section>;
}
