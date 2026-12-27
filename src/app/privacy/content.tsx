export const metadata = { title: 'Privacy Policy', alternates: { canonical: '/privacy' } };

export default function Privacy() {
  return (
    <article className="mx-auto max-w-3xl space-y-5">
      <h1>Privacy Policy</h1>
      <div className="panel space-y-4 leading-relaxed">
        <p><strong>We never sell your personal data.</strong> We use your email to run your account, send verification, Magic Link sign-in, and password reset emails, and contact you about your orders or support requests. We use the email and optional ZIP code you provide for DropWatch™ alerts and relevant nearby store links. You can unsubscribe from an alert email. If you use SoldKicks Mail, we process messages to deliver them and forward copies to your verified sign-in email only if you turn forwarding on.</p>
        <p>We use order and shipping information to fulfill purchases, handle returns and refunds, and help resolve disputes. We share the details needed to ship an order with the seller. If a supplier ships on the seller’s behalf, the seller may provide that supplier the delivery details needed for that order. Stripe processes payment and payout information and may verify seller identity. Don’t share payment details in chat.</p>
        <p>Profiles, listings, photos, live broadcasts, and public chat may be visible to other people. We process that content and basic technical information to operate and secure the service. Cookies and local storage help keep you signed in and make site features work.</p>
        <p>Our hosting, database, email, video, and payment providers process information to run SoldKicks, sometimes in other countries. We limit access and keep information as needed to run the service, prevent fraud, resolve disputes, and meet legal obligations.</p>
        <p>For privacy questions or to ask to access, correct, or delete your data, email <a className="underline break-all" href="mailto:support@soldkicks.com">support@soldkicks.com</a>. We’ll post updates here and provide additional notice when required.</p>
      </div>
    </article>
  );
}
