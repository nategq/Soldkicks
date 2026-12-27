import Link from 'next/link';

export const metadata={title:'About SoldKicks',description:'Get to know SoldKicks, the independent sneaker marketplace and release tracker.',alternates:{canonical:'/about'}};

export default function About() {
  return <article className="mx-auto max-w-3xl space-y-5">
    <h1>About SoldKicks</h1>
    <div className="panel space-y-4 leading-relaxed">
      <p>SoldKicks is an independent sneaker marketplace and release tracker. Browse fixed-price sneakers, watch live auctions, or explore <Link className="underline" href="/releases">DropWatch™</Link> to follow upcoming releases and get email reminders. Browsing and watching do not require a card.</p>
      <p>Sellers can use SmartScan™ for suggested listing details or go live to show their pairs. Live independent seller onboarding, checkout, and payouts are coming soon. Eligible SoldKicks Official Drops use a separate checkout. Where supplier fulfillment is offered, buyers can check the expected shipping timeframe before ordering.</p>
      <p>Sign up with an email you already have. After verification, buyers and sellers can claim an optional SoldKicks Mail address, open it in their dashboard, and forward copies to their personal email. For account help, see <Link className="underline" href="/faq#account-access">Magic Link and password reset</Link>.</p>
      <p>Have a suggestion? Email <a className="underline" href="mailto:feedback@soldkicks.com">feedback@soldkicks.com</a>.</p>
    </div>
    <p><Link className="underline" href="/faq">How SoldKicks works</Link> · <Link className="underline" href="/seller-guide">Seller Guide</Link></p>
  </article>;
}
