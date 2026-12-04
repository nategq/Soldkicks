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
      subject:'🚀 You’re ready to sell on SoldKicks!',
      text:'Your Stripe Connect setup is complete. Your SoldKicks seller account is ready to take orders and receive payouts.\n\nOpen Seller Studio: https://soldkicks.com/sell/studio\nList your first pair: https://soldkicks.com/sell/post\n\nClaim a free @soldkicks.com email address in your dashboard: https://soldkicks.com/profile/mail\n\nNeed help? Email support@soldkicks.com.',
      html:`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background-color:#f4f6fa;color:#142036;font:16px/1.6 Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f6fa"><tr><td align="center" style="padding:18px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:540px;border-top:6px solid #006bb6;border-radius:10px">
<tr><td align="center" style="padding:22px 20px 12px;background-color:#ffffff"><img src="https://soldkicks.com/soldkicks-email-logo.png" width="190" height="96" alt="SoldKicks" style="display:block;width:190px;max-width:100%;height:auto;border:0;color:#006bb6;font:bold 22px Arial,sans-serif"></td></tr>
<tr><td style="padding:8px 22px 26px">
<p style="margin:0;color:#006bb6;font-size:14px;font-weight:bold">✅ STRIPE CONNECT COMPLETE</p>
<h1 style="margin:8px 0 14px;color:#142036;font-size:28px;line-height:1.2">You’re ready to sell!</h1>
<p style="margin:0 0 20px">Your Stripe Connect setup is complete. Your SoldKicks seller account is ready to take orders and receive payouts.</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 12px"><tr><td bgcolor="#f58426" style="border-radius:8px"><a href="https://soldkicks.com/sell/studio" style="display:inline-block;padding:13px 18px;border-radius:8px;color:#142036;font-weight:bold;text-decoration:none">Open Seller Studio 🔥</a></td></tr></table><p style="margin:0"><a href="https://soldkicks.com/sell/post" style="color:#005a9c;font-weight:bold">List your first pair 👟</a></p>
<p style="margin:20px 0 0;color:#142036"><strong>📫 Get your SoldKicks email.</strong> <a href="https://soldkicks.com/profile/mail" style="color:#005a9c;font-weight:bold">open SoldKicks Mail</a> to claim a free <strong>@soldkicks.com</strong> address. We’ll suggest your profile username if it’s available.</p>
<div style="margin-top:22px;color:#43506a;font-size:14px"><p>Need help? <a href="mailto:support@soldkicks.com" style="color:#005a9c;font-weight:bold">Contact SoldKicks Support</a>.</p></div>
</td></tr></table>
</td></tr></table>
</body></html>`,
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
