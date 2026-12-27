import Link from 'next/link';
import {liveBidFreeNotice} from '@/lib/live-auction-payment-policy';

export const metadata={title:'Auction Rules',description:'How SoldKicks bids and winning payments work.',alternates:{canonical:'/auction-rules'}};

export default function AuctionRules(){
  return <article className="mx-auto max-w-2xl space-y-6">
    <h1>Auction Rules</h1>
    <section className="panel space-y-2">
      <h2>Live auctions with automatic winner payment</h2>
      <p>Save a card and shipping details before bidding. {liveBidFreeNotice}</p>
      <p>If someone else changes the price before your bid is accepted, check the new amount and tap again. We won’t accept a higher bid for you automatically.</p>
    </section>
    <section className="panel space-y-2">
      <h2>Who wins and when you pay</h2>
      <p>In a live auction with a countdown, the highest accepted bid before the server’s timer reaches zero wins. In an auction without a timer, the seller closes the bidding.</p>
      <p>Only the winner is charged, for the final winning bid, on the saved card. If that payment is declined, needs your bank’s approval, or is canceled, the item isn’t sold and the seller may run it again. While a payment is still processing, it is not confirmed and the item does not ship.</p>
    </section>
    <section className="panel space-y-2">
      <h2>Other auctions and test checkout</h2>
      <p>These automatic-payment rules only apply to live auctions that show the free-bidding notice. Other auctions follow the payment instructions shown on the listing. If the site shows a test checkout, don’t enter real payment details.</p>
    </section>
    <p className="flex flex-wrap gap-4"><Link className="underline" href="/auctions">Browse auctions</Link>
      <Link className="underline" href="/live-rooms">Live rooms</Link><Link className="underline" href="/faq#auction-holds">FAQ</Link></p>
  </article>;
}
