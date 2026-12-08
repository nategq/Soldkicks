import Link from 'next/link';
import StripeAuthenticatorHelp from '@/components/StripeAuthenticatorHelp';
import {sellerEntry,sellerSetupSteps} from '@/lib/seller-entry.mjs';
import {liveSellerPilotEntryPath} from '@/lib/soldkicks-live-seller-onboarding-pilot.mjs';

export default function SellerSetupStatus({privateSetup,existingSeller,overview=false}:{
  privateSetup:boolean;
  existingSeller:boolean;
  overview?:boolean;
}){
  return <section className="panel space-y-3" aria-label="Seller setup">
    <h2>Seller Setup</h2>
    <p className="text-sm">{existingSeller
      ?'Your existing SoldKicks seller profile is still available. Live independent checkout and payouts are not enabled.'
      :privateSetup
      ?'Your account can continue to private seller setup. You’ll finish any outstanding verification or payout steps securely on Stripe.'
      :'Stripe has approved SoldKicks to create live seller accounts and charges. Public seller setup, independent checkout, and payouts are not enabled yet.'}</p>
    {privateSetup?<Link className="button primary inline-flex min-h-11 items-center font-bold" href={liveSellerPilotEntryPath}>Complete Seller Setup</Link>
      :overview&&existingSeller?<Link className="button primary inline-flex min-h-11 items-center font-bold" href={sellerEntry(true,true).href}>Open Seller Studio</Link>
      :overview?<a className="button primary inline-flex min-h-11 items-center font-bold" href="#seller-setup-steps" aria-describedby="seller-setup-steps-hint">Become a Seller</a>:null}
    {overview&&!existingSeller&&<div id="seller-setup-steps" className="scroll-mt-24 space-y-2">
      <h3 className="font-bold">How seller setup works</h3>
      <p id="seller-setup-steps-hint" className="muted text-sm">{privateSetup?'Complete only the steps Stripe shows as outstanding.':'See what you’ll need when public setup opens. No action is required now.'}</p>
      <ol className="list-inside list-decimal space-y-1 text-sm">{sellerSetupSteps.map(step=><li key={step}>{step}</li>)}</ol>
    </div>}
    {!existingSeller&&<StripeAuthenticatorHelp/>}
    <p className="muted text-sm">SoldKicks Official Drops use a separate checkout.</p>
  </section>;
}
