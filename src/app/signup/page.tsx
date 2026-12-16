import type {Metadata} from 'next';
import Link from 'next/link';
import InnerBrandSurface from '@/components/InnerBrandSurface';
import {appShareImage} from '@/lib/app-sharing';
import LoginForm from '../login/LoginForm';

const title='Create a Sneaker Marketplace Account';
const description='Create a free SoldKicks account. Sneaker sellers and boutiques can indicate seller interest; account signup does not activate seller access, auctions or payments.';

export const metadata:Metadata={
  title,description,alternates:{canonical:'/signup'},
  openGraph:{title,description,type:'website',siteName:'SoldKicks',url:'/signup',images:[appShareImage]},
  twitter:{card:'summary_large_image',title,description,images:[appShareImage]},
};

export default function SignupPage(){
  return <InnerBrandSurface showLogo className="mx-auto max-w-xl space-y-4 px-4 py-6 sm:px-8 sm:py-8">
    <LoginForm hasLinkError={false} startSellerSignUp/>
    <p className="mx-auto max-w-md text-sm text-zinc-300">Creating an account does not grant seller approval. See the{' '}
      <Link href="/seller-guide" className="underline">seller guide</Link> for setup and current availability.</p>
  </InnerBrandSurface>;
}
