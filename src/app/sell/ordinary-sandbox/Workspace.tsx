import 'server-only';
import Link from 'next/link';
import FixtureListing from './FixtureListing';
import {ordinarySandboxActorProofAvailable} from '@/lib/ordinary-sandbox-actor-proof.mjs';
import type {User} from '@supabase/supabase-js';
import SignedInAccountLabel from '@/components/SignedInAccountLabel';
import {accountIdentity} from '@/lib/signed-in-account';
import {canShowOrdinarySandboxSetup,ordinarySandboxSetupPath} from '@/lib/ordinary-seller-sandbox-entry';

export default function OrdinarySandboxWorkspace({user,view}:{user:User;view:'buyer'|'account'|'studio'|'post'|'storefront'}){
 const labels={buyer:'Buyer Dashboard',account:'Seller Account',studio:'Seller Studio',post:'Post Sneakers',storefront:'Sandbox Storefront'};
 const setup=canShowOrdinarySandboxSetup(user);
 return <section className="mx-auto max-w-2xl space-y-4" aria-label="Private Sandbox seller workspace">
  <header className="space-y-2">
    <p className="font-bold text-orange-300">Private Sandbox · No real payments</p>
    <h1>{labels[view]}</h1>
    <SignedInAccountLabel account={accountIdentity(user)}/>
  </header>
  <section className="panel space-y-2">
    <h2>Fixed-price seller setup</h2>
    <p>No live auctions are required. This rehearsal does not enable live listing, checkout, shipping or payouts.</p>
    {!setup&&<p role="status">Seller verification is unconfirmed. The private Sandbox setup connection is not enabled for this deployment.</p>}
    {view==='storefront'&&<p>This is an owner-only preview. Public inventory and checkout are not shown here.</p>}
    <div className="flex flex-wrap gap-2">
      {setup&&<Link href={ordinarySandboxSetupPath} className="button primary min-h-11">Open fixed-price seller setup</Link>}
      {view!=='account'&&<Link href="/profile?view=seller" className="button min-h-11">Seller Account</Link>}
      {view!=='buyer'&&<Link href="/profile" className="button min-h-11">Buyer Dashboard</Link>}
      {view!=='studio'&&<Link href="/sell/studio" className="button min-h-11">Seller Studio</Link>}
      {view!=='post'&&<Link href="/sell/post" className="button min-h-11">Post Sneakers</Link>}
      {view!=='storefront'&&<Link href={'/sellers/'+user.id+'?view=settings'} className="button min-h-11">Preview my test storefront</Link>}
    </div>
  </section>
  {setup&&ordinarySandboxActorProofAvailable()&&process.env.SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION==='enabled'&&
   (view==='post'||view==='storefront'||view==='studio')&&<FixtureListing editable={view!=='storefront'}/>}
 </section>;
}
