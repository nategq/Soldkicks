import 'server-only';
import {admin} from '@/lib/server';
import {sellerReadyEmailCanRetry} from '@/lib/seller-ready-email-policy';

export async function notifySellerReady(client: ReturnType<typeof admin>, sellerId: string) {
  if (process.env.VERCEL_ENV !== 'production' || process.env.STRIPE_MODE !== 'live') return;

  const {data:existing,error:lookupError}=await client
    .from('seller_ready_email_deliveries').select('created_at,accepted_at').eq('seller_id',sellerId).maybeSingle();
  if (lookupError) throw new Error('Seller email status lookup failed');
  if (existing?.accepted_at) return;
  if (existing && !sellerReadyEmailCanRetry(existing.created_at,Date.now())) {
    console.error('Seller ready email attempt expired without confirmed acceptance');
    return;
  }

  const {data:{user},error:userError}=await client.auth.admin.getUserById(sellerId);
  if (userError) throw new Error('Seller email lookup failed');
  // Never send to the Stripe contact email or an unconfirmed address.
  if (!user?.email || !user.email_confirmed_at) return;
  const key=process.env.RESEND_API_KEY;
  const from=process.env.RESEND_FROM_EMAIL;
  if (!key || !from) throw new Error('Seller email configuration missing');

  if (!existing) {
    const {error}=await client.from('seller_ready_email_deliveries')
      .upsert({seller_id:sellerId},{onConflict:'seller_id',ignoreDuplicates:true});
    if (error) throw new Error('Seller email reservation failed');
  }

  const response=await fetch('https://api.resend.com/emails',{
    method:'POST',
    headers:{
      Authorization:'Bearer '+key,'Content-Type':'application/json',
      'Idempotency-Key':'soldkicks/seller-ready/'+sellerId,
    },
    body:JSON.stringify({
      from,
      to:[user.email],
      subject:'You’re ready to sell on SoldKicks',
      text:'Your Stripe Connect onboarding is complete, and your SoldKicks seller account is ready.\n\nList your first sneaker: https://soldkicks.com/sell/post\n\nNeed help? Email support@soldkicks.com.',
      html:'<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#171717"><p style="color:#1749c6;font-weight:bold">SoldKicks</p><h1>You’re ready to sell</h1><p>Your Stripe Connect onboarding is complete, and your SoldKicks seller account is ready.</p><p><a style="color:#1749c6;font-weight:bold" href="https://soldkicks.com/sell/post">List your first sneaker</a></p><p>Need help? Email <a href="mailto:support@soldkicks.com">support@soldkicks.com</a>.</p></div>',
    }),
    signal:AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Seller ready email rejected: '+response.status);
  const {id}=await response.json() as {id?:unknown};
  if (typeof id!=='string'||!id) throw new Error('Seller ready email acceptance was not confirmed');

  const {error}=await client.from('seller_ready_email_deliveries')
    .update({accepted_at:new Date().toISOString()}).eq('seller_id',sellerId).is('accepted_at',null);
  if (error) throw new Error('Seller email receipt could not be saved');
}
