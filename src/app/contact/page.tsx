import Link from 'next/link';

export const metadata={title:'Contact SoldKicks',alternates:{canonical:'/contact'}};

export default function Contact(){
  return <article className="mx-auto max-w-3xl space-y-5">
    <h1>Contact SoldKicks</h1>
    <section className="panel space-y-4">
      <p>Questions about buying, selling or your account?</p>
      <p><a className="underline" href="tel:+13477624704">(347) 762-4704</a></p>
      <p><a className="underline break-all" href="mailto:support@soldkicks.com">support@soldkicks.com</a></p>
      <p>For help with an order, open it in your <Link className="underline" href="/profile">profile</Link>.</p>
    </section>
    <p><Link className="underline" href="/faq">How It Works / FAQ</Link></p>
  </article>;
}
