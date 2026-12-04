import Link from 'next/link';

export const metadata={title:'Auction Rules',description:'How SoldKicks bids, payment holds, and winning payments work.'};

export default function AuctionRules(){
  return <article className="mx-auto max-w-2xl space-y-6">
    <h1>Auction Rules</h1>
    <section className="panel space-y-2">
      <h2>Live auctions that show a card hold</h2>
      <p>Save a card and shipping details before bidding. When you tap Bid, we ask your card issuer to authorize the exact amount shown. This is a temporary hold, not a purchase. It can reduce your available balance or credit and may appear as pending.</p>
      <p>We can’t see your bank balance. If your card issuer declines the amount, the bid doesn’t count. If someone else changes the price before your bid is accepted, check the new amount and tap again. We won’t accept a higher bid for you automatically.</p>
    </section>
    <section className="panel space-y-2">
      <h2>Who wins and when you pay</h2>
      <p>In a live auction with a countdown, the highest accepted bid before the server’s timer reaches zero wins. A bid still waiting for card approval when time runs out does not count. In an auction without a timer, the seller closes the bidding.</p>
      <p>Only the winner is charged, for the final winning bid. We request release of holds that aren’t used. Your card issuer decides when the funds or credit become available again. If payment can’t be completed, the item isn’t sold and the seller may run it again.</p>
    </section>
    <section className="panel space-y-2">
      <h2>Other auctions and test checkout</h2>
      <p>These hold rules only apply to live auctions that show the card-hold notice. Other auctions follow the payment instructions shown on the listing. If the site shows a test checkout, don’t enter real payment details.</p>
    </section>
    <p className="flex flex-wrap gap-4"><Link className="underline" href="/auctions">Browse auctions</Link>
      <Link className="underline" href="/live-rooms">Live rooms</Link><Link className="underline" href="/faq#auction-holds">FAQ</Link></p>
  </article>;
}
