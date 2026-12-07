import Link from 'next/link';
import ShoppingBag from './shopping-bag';

export const metadata={title:'Shopping Bag',robots:{index:false,follow:true}};

export default function CartPage(){
  return <main className="shell space-y-4 py-6">
    <h1 className="text-2xl font-bold">Shopping Bag</h1>
    <p className="muted">Pairs are saved on this browser, not reserved. Open a listing to buy where checkout is available.</p>
    <ShoppingBag/>
    <Link className="button" href="/marketplace">Continue Shopping</Link>
  </main>;
}
