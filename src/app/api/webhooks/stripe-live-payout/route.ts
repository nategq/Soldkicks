import Stripe from 'stripe';
import {notifyMarketplace} from '@/lib/marketplace-notifications';
import {admin} from '@/lib/server';

export const runtime='nodejs';

export async function POST(request:Request) {
  const secret=process.env.STRIPE_LIVE_PAYOUT_WEBHOOK_SECRET?.trim();
  if(process.env.VERCEL_ENV!=='production'||!secret)return new Response('Unavailable',{status:503});
  const signature=request.headers.get('stripe-signature');
  if(!signature)return new Response('Invalid signature',{status:400});
  let event:Stripe.Event;
  try{event=Stripe.webhooks.constructEvent(await request.text(),signature,secret);}
  catch{return new Response('Invalid signature',{status:400});}
  if(!event.livemode||!event.account||!/^acct_[A-Za-z0-9]+$/.test(event.account)||
    (event.type!=='payout.paid'&&event.type!=='payout.failed'))
    return Response.json({received:true,ignored:true});
  const payout=event.data.object;
  const paid=event.type==='payout.paid';
  if(payout.object!=='payout'||!/^po_[A-Za-z0-9]+$/.test(payout.id)||!payout.livemode||
    payout.status!==(paid?'paid':'failed')||event.created<Math.floor(Date.now()/1000)-72000)
    return Response.json({received:true,ignored:true});
  try{
    const {data:profile,error}=await admin().from('marketplace_profiles').select('id')
      .eq('stripe_account_id',event.account).maybeSingle();
    if(error)throw error;
    if(profile&&await notifyMarketplace({
      userId:profile.id,eventId:payout.id,kind:paid?'payout-paid':'payout-failed',
      subject:paid?'Your SoldKicks payout was sent':'A SoldKicks payout needs attention',
      title:paid?'Stripe sent your payout':'Stripe could not complete your payout',
      message:paid?'Visit your seller dashboard to review your Stripe payout status.':'Sign in to check your payout settings and Stripe’s next steps.',
      href:'/sell',cta:'Open Orders & Payouts',
    })==='retry')return new Response('Retry event',{status:503});
    return Response.json({received:true});
  }catch{
    console.error('Stripe payout notification failed');
    return new Response('Retry event',{status:503});
  }
}
