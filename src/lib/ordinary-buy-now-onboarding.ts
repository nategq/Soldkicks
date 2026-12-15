export const ordinaryTermsVersion='2026-12-12-direct-v1';
export const ordinaryOnboardRoute='/api/ordinary-buy-now/onboard';
export const ordinarySellerPage='/sell/ordinary';

export const ordinaryAccountId=/^acct_[A-Za-z0-9]{3,80}$/;

export function ordinaryHostedOnboardingLink(value:string) {
  try {
    const link=new URL(value);
    return link.origin==='https://connect.stripe.com'&&!link.username&&!link.password&&
      link.pathname.startsWith('/setup/')&&!link.hash?link.href:null;
  } catch { return null; }
}

// Stripe can remove idempotency keys after 24 hours. Never retry an
// unbound creation after this conservative window, even with the same key.
export function ordinaryEnrollmentRetryAllowed(acceptedAt:string,now=Date.now()) {
  const age=now-Date.parse(acceptedAt);
  return Number.isFinite(age)&&age>=0&&age<22*3600_000;
}

// Pause new Checkout sessions without disabling webhook processing or order access.
export function ordinaryCheckoutIntakePaused(env:NodeJS.ProcessEnv) {
  return env.ORDINARY_BUY_NOW_INTAKE_PAUSED==='1';
}
