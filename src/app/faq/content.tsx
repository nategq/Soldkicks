import HomeLink from '@/components/HomeLink';
import Link from 'next/link';
import {liveBidHoldNotice} from '@/lib/live-auction-payment-policy';
import {soldKicksMailForwarding,soldKicksMailLimits,soldKicksMailRules} from '@/lib/soldkicks-mail-setup-copy';

export const metadata = { title: 'Frequently asked questions' };

const questions: { question: string; answer: React.ReactNode; id?: string }[] = [
  {
    id: 'browse-marketplace',
    question: 'Where do I shop, watch live, or find a seller?',
    answer: <div className="space-y-2">
      <p>Browse shops and watch streams without an account. Sign in to buy, bid, chat, or sell.</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><Link className="underline" href="/marketplace">All</Link> shows a quick look at live hosts and sneakers for sale. Tap <strong>See More Live</strong> or <strong>See More Sneakers</strong> to keep browsing.</li>
        <li><Link className="underline" href="/marketplace?tab=sneakers">Sneakers</Link> is for listings, not streams. Search for a pair or switch to <Link className="underline" href="/marketplace?tab=sneakers&amp;category=streetwear">Streetwear</Link>.</li>
        <li><Link className="underline" href="/marketplace?tab=live">Live</Link> shows active hosts without a product grid. Pick a host to enter a Live Room for the broadcast, chat, and current item or auction. Tap <strong>Visit storefront</strong> to browse their shop.</li>
        <li>Tap an independent seller’s sneaker to open their storefront with that sneaker highlighted. The storefront at <strong>soldkicks.com/@handle</strong> shows their full shop and their stream when they’re live. Find more sellers in <Link className="underline" href="/members">Members</Link>.</li>
      </ul>
    </div>,
  },
  {
    id: 'official-drops-checkout',
    question: 'How do I buy, and what are SoldKicks Official Drops?',
    answer: <div className="space-y-2">
      <p><strong>SoldKicks Official Drops</strong> are listings sold by SoldKicks. Look for the section on the <HomeLink className="underline">homepage</HomeLink> when a drop is available. Eligible Official Drops use Stripe’s secure checkout without requiring a saved card.</p>
      <p>Live checkout for independent sellers is coming soon. Listings marked <strong>Preview</strong> can be browsed but don’t take real payments. If the site shows a test checkout, don’t enter real payment details. Find your orders and shipping updates in your <Link className="underline" href="/profile">profile</Link>.</p>
    </div>,
  },
  {
    id: 'storefront-bids',
    question: 'How are storefront bids different from Live Room auctions?',
    answer: <p>Open for Bids listings have their own countdown and can run alongside Buy Now listings. The storefront timer ends at the posted time and does not extend. These bids are in <strong>Preview</strong>: use a Stripe test card only. No real charge or card hold is made. When Sandbox settlement is enabled, the highest bidder’s consented test card may receive a test payment. If it needs attention, look for Complete test payment in My Purchases. Live Room auctions are separate.</p>,
  },
  {
    id: 'auction-holds',
    question: 'Why do I see a pending hold when I bid live?',
    answer: <div className="space-y-2"><p>{liveBidHoldNotice}</p>
      <p>For live auctions that show a card-hold notice, your bank must approve the full bid amount before your bid counts. If it declines, no bid is placed. In a timed auction, only the highest approved bid before zero wins. See the <Link className="underline" href="/auction-rules">Auction Rules</Link>.</p>
    </div>,
  },
  {
    question: 'How do I sell sneakers and get paid?',
    answer: <p>Live independent seller onboarding, checkout, and payouts are coming soon. Our planned U.S. fee is <strong>5.9% per sale</strong>, plus Stripe’s standard estimate of <strong>2.9% + $0.30</strong> for a successful U.S. domestic card payment. Actual processing rates may vary. Eligible SoldKicks Official Drops have a separate checkout. See the <Link className="underline" href="/seller-guide">Seller Guide</Link> for details.</p>,
  },
  {
    id: 'account-access',
    question: 'How do I sign up, use a Magic Link, or reset my password?',
    answer: <p>Open <Link className="underline" href="/login">Log In / Sign Up</Link> and register with an email you already use, such as Gmail or iCloud. Open the newest SoldKicks verification email and confirm to get to your dashboard. Choose <strong>Magic Link</strong> to sign in without a password. If you forgot your password, choose <Link className="underline" href="/login?forgot=1">Forgot Password?</Link> below the password field, then follow the email to <strong>Create New Password</strong>. A SoldKicks Mail address is optional and never required for account access.</p>,
  },
  {
    id: 'dropshipping',
    question: 'How does supplier fulfillment (dropshipping) work?',
    answer: <p>On eligible dropship listings, a supplier ships the pair on the seller’s behalf. Check the listing’s estimated shipping time before you buy. The seller remains responsible for authenticity, fulfillment, tracking, and order support. Pay only through SoldKicks checkout. After shipment, look for tracking in your order and by email.</p>,
  },
  {
    id: 'supplier-hub',
    question: 'Can I sell without keeping inventory?',
    answer: <p>If you’re eligible to sell, open <Link className="underline" href="/sell/studio/dropship-suppliers">Seller Studio → Dropship Suppliers</Link>. Browse approved catalogs, upload a CSV, or connect a supported feed. Check the size, stock, photos, shipping estimate and margin, then choose <strong>Import &amp; publish</strong>. Your supplier ships the item, but you’re still responsible for authenticity, delivery and support. Independent seller checkout is in preview until live payouts are enabled. See the <Link className="underline" href="/seller-guide#supplier-hub">seller’s supplier setup guide</Link>.</p>,
  },
  {
    id: 'smartscan',
    question: 'How do I identify a sneaker with SmartScan™?',
    answer: <div className="space-y-2">
      <p>Tap <Link className="underline" href="/scan">SoldKicks SmartScan™ (Free)</Link> on the SoldKicks homepage. Point the live camera at a sneaker, its box barcode, or a printed style tag. It scans automatically, without a shutter button. Confirm, tap Not This Sneaker, or send a correction and the camera is ready for the next sneaker. This is a free lookup, not a listing. Camera images stay on your device unless you opt in to share a single frame with Google Gemini, where that pilot is available. An AI suggestion is not a verified catalog match.</p>
      <p>Compare your live scan in the slide-up result panel with the catalog reference when available. Tap <strong>Confirm Sneaker</strong> if it’s right. Exact matches help rank trusted catalog results. If it’s wrong, open <strong>Edit Sneaker</strong> to pick or enter a correction. You can also enter the size printed on the tag, but it’s always optional. Corrections and size tags go to admin review before they enter the trusted library.</p>
      <p>SmartScan identifies sneakers. It doesn’t authenticate a pair, post an item, or start a bid. Use <strong>Post Sneakers</strong> for Buy Now or storefront bids, or <strong>Go Live</strong> in Seller Studio for live auctions.</p>
    </div>,
  },
  {
    question: 'How do DropWatch™ alerts work?',
    answer: <p>Open the <Link className="underline" href="/releases">release calendar</Link>, pick a sneaker, and choose <strong>Follow Release</strong>. Verify your email to get drop-day alerts for confirmed releases. You may also get a one-hour reminder when there’s a confirmed launch time. ZIP code is optional, and you can unsubscribe from the email.</p>,
  },
  {
    id: 'soldkicks-mail',
    question: 'SoldKicks Email, iPhone Setup & Usage Rules 📧',
    answer: <div className="space-y-3">
      <p>Buyers and sellers can claim an optional @soldkicks.com address after verifying the email they used to sign up. Open <Link className="underline" href="/profile/mail/setup">Email Setup</Link> in either dashboard to see or copy your claimed address. If you don’t have one, open <Link className="underline" href="/profile/mail">SoldKicks Mail</Link> to claim an available address. We suggest your profile username if it fits. Reserved names are blocked, and addresses aren’t reassigned.</p>
      <p><strong>Get mail on your personal device.</strong> Turn on forwarding in Email Setup to receive copies at your verified Gmail, iCloud, Yahoo, or other sign-in address. Your personal mail app handles notifications. Reply from your SoldKicks inbox to send from @soldkicks.com. There’s no IMAP or SMTP setup.</p>
      <p><strong>Add the inbox to your iPhone.</strong> In Safari, open <Link className="underline" href="/profile/mail">soldkicks.com/profile/mail</Link>. Tap Share, then Add to Home Screen. Turn on Open as Web App if shown, then tap Add. On other devices, bookmark the inbox.</p>
      <p><strong>Limits &amp; rules 5️⃣.</strong> {soldKicksMailLimits} {soldKicksMailForwarding} Receiving does not spend an app sending slot, but provider limits still apply. You’ll see a private notice when one send remains.</p>
      <p>{soldKicksMailRules}</p>
      <p>Send new mail to a SoldKicks address or an existing order contact. You can reply to a message already in your inbox.</p>
    </div>,
  },
  {
    id: 'home-screen-app',
    question: 'How do I add or remove the SoldKicks app?',
    answer: <p>Tap <Link className="underline" href="/get-app" data-install-app aria-haspopup="dialog">Get App</Link>. On iPhone, open SoldKicks in Safari, then tap <strong>Share → Add to Home Screen</strong>. On Android, use Chrome’s install prompt or menu. It’s free and there’s no App Store download. To remove it, press and hold the Home Screen icon and choose Remove, Delete or Uninstall. Your SoldKicks account stays intact.</p>,
  },
  {
    question: 'Where can I get help with an order?',
    answer: <p>Open the order in your <Link className="underline" href="/profile">profile</Link> to contact the seller or report a problem. See <Link className="underline" href="/buyer-protection">Buyer Protection &amp; Refunds</Link> or email <a className="underline" href="mailto:support@soldkicks.com">support@soldkicks.com</a>.</p>,
  },
];

export default function FAQ({inDrawer=false}:{inDrawer?:boolean}) {
  return (
    <article className="mx-auto max-w-2xl space-y-6">
      <h1>How SoldKicks Works</h1>
      <p>SoldKicks is an independent sneaker marketplace and release tracker. We’re rolling out new features as we grow. Have an idea that would make SoldKicks better? Email <a className="underline" href="mailto:feedback@soldkicks.com">feedback@soldkicks.com</a>.</p>
      <p className="text-sm"><Link className="underline" href="/about">About SoldKicks</Link> · <Link className="underline" href="/seller-guide">Seller Guide</Link></p>
      <h2>Frequently asked questions</h2>
      <div className="space-y-3">
        {questions.map(({ question, answer, id }) => (
          <details key={question} id={id && (inDrawer ? `drawer-${id}` : id)} data-info-anchor={inDrawer ? id : undefined} name={inDrawer ? "soldkicks-drawer-faq" : "soldkicks-faq"} className="panel border-[#103e64]! bg-[#081c31]! hover:border-[#006BB6]!">
            <summary className="cursor-pointer rounded-sm font-semibold marker:text-[#F58426] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F58426]">
              {question}
            </summary>
            <div className="mt-3 leading-relaxed">{answer}</div>
          </details>
        ))}
      </div>
    </article>
  );
}
