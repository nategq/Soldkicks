import type {Metadata} from 'next';
import Link from 'next/link';
import InnerBrandSurface from '@/components/InnerBrandSurface';
import {verifiedRecovery} from './security';
import ResetForm from './ResetForm';

export const metadata:Metadata={title:'Reset Password',robots:{index:false,follow:false},referrer:'no-referrer'};

export default async function ResetPassword(){
  const auth=await verifiedRecovery();
  return <InnerBrandSurface className="mx-auto max-w-xl p-4 sm:p-8">
    <section className="panel space-y-4">
      <h1>Choose a new password</h1>
      {auth?<ResetForm/>:<p role="alert">This reset link is no longer valid. Request a fresh link, then open it in the same browser.</p>}
      <Link className="inline-block underline" href="/login?forgot=1">Request a new reset link</Link>
    </section>
  </InnerBrandSurface>;
}
