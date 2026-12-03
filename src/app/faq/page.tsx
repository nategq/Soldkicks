import Link from 'next/link';

export const metadata = { title: 'Frequently asked questions' };

const questions = [
  {
    question: 'What is SoldKicks?',
    answer: (
      <p>SoldKicks is a peer-to-peer sneaker marketplace where you can shop independent seller storefronts, bid in live auctions, and discover releases in SoldKicks Official Drops.</p>
    ),
  },
  {
    question: 'How do I buy sneakers?',
    answer: (
      <ul className="list-disc space-y-2 pl-5">
        <li><strong>Browse.</strong> See fresh listings on the <Link className="underline" href="/#sneaker-feed">homepage</Link>, open a seller’s storefront to browse their available pairs, or search the <Link className="underline" href="/marketplace">marketplace</Link>.</li>
        <li><strong>Shop Official Drops.</strong> Look below the homepage live rooms for releases from SoldKicks when a drop is available.</li>
        <li><strong>Bid live.</strong> Open a <Link className="underline" href="/live-rooms">Live Room</Link> to watch sellers showcase sneakers, chat, and bid before the timer ends. Live bids require a saved card.</li>
        <li><strong>Check out securely.</strong> Use Buy Now or pay for a winning bid when checkout is available. See your order and any shipping updates in your <Link className="underline" href="/profile">profile</Link>.</li>
      </ul>
    ),
  },
  {
    question: 'How do I sell sneakers?',
    answer: (
      <ol className="list-decimal space-y-2 pl-5">
        <li><strong>Scan and list.</strong> After seller verification, tap <Link className="underline" href="/sell/post">+ Post Sneakers</Link> and point your camera at the shoe or box. SmartScan™ can suggest listing details in seconds for you to review.</li>
        <li><strong>Choose how to sell.</strong> Set a fixed price, list a timed auction, or open <Link className="underline" href="/sell/studio">Seller Studio</Link> to go live and run a video auction.</li>
        <li><strong>Get discovered.</strong> The homepage features sellers’ newest available fixed-price pairs before featuring more pairs from the same seller. Buyers can see your full available inventory in your storefront.</li>
        <li><strong>Manage orders and payouts.</strong> Use your <Link className="underline" href="/sell">Seller Dashboard</Link> to track sales and add shipping details. Check payout setup in your <Link className="underline" href="/profile">profile</Link>.</li>
      </ol>
    ),
  },
  {
    question: 'What does it cost to sell?',
    answer: (
      <p>Early-access registration is free with no monthly membership fee. SoldKicks applies a 7% seller fee to independent sales when payments are available.</p>
    ),
  },
  {
    question: 'What should I include in a listing?',
    answer: (
      <p>Choose the size and sizing system printed on the sneaker or box. Describe the condition, show any wear in clear photos, and note whether the original box is included. <Link className="underline" href="/authenticity">Counterfeit and unauthorized replica sneakers are prohibited.</Link></p>
    ),
  },
  {
    question: 'How do I get help with an order?',
    answer: (
      <p>Open your order in your <Link className="underline" href="/profile">profile</Link> to message the seller or report a problem to SoldKicks. See the <Link className="underline" href="/buyer-protection">Buyer Protection &amp; Refunds</Link> policy, or contact <a className="underline break-all" href="mailto:support@soldkicks.com">support@soldkicks.com</a> or <a className="underline" href="tel:+13477624704">(347) 762-4704</a>.</p>
    ),
  },
];

export default function FAQ() {
  return (
    <article className="mx-auto max-w-2xl space-y-6">
      <h1>SoldKicks FAQ</h1>
      <div className="space-y-3">
        {questions.map(({ question, answer }) => (
          <details key={question} name="soldkicks-faq" className="panel border-[#103e64]! bg-[#081c31]! hover:border-[#006BB6]!">
            <summary className="cursor-pointer rounded-sm font-semibold marker:text-[#F58426] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F58426]">
              {question}
            </summary>
            <div className="mt-3 leading-relaxed">{answer}</div>
          </details>
        ))}
      </div>
      <p><Link className="underline" href="/terms">Terms of Service</Link> · <Link className="underline" href="/privacy">Privacy Policy</Link></p>
    </article>
  );
}
