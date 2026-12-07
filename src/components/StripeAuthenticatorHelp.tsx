import Link from 'next/link';

export default function StripeAuthenticatorHelp(){
  return <p className="text-sm">
    Check your Stripe sign-in email for verification requests and updates.{' '}
    <Link href="/faq#stripe-authenticator" className="underline underline-offset-4">How to set up a Stripe authenticator</Link>
  </p>;
}
