import Stripe from 'stripe';
import {z} from 'zod';
import {admin, stripeForMode, viewer} from '@/lib/server';
import {orderStripeMode} from '@/lib/official-checkout-policy';
import {paidOrderStatuses} from '@/lib/orders';
import {winnerAuctionPreview} from '@/lib/seller-direct-auction-winner-charge.mjs';
import {retrieveSandboxWinnerReceipt} from '@/lib/seller-direct-auction-winner-receipt.mjs';

export async function GET(request: Request, {params}: {params: Promise<{id: string}>}) {
  const user = await viewer();
  const {id} = await params;
  const headers = {'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer'};
  if (!user || !z.uuid().safeParse(id).success) return new Response(null, {status: 404, headers});

  try {
    const client=admin();
    const {data, error} = await client.from('orders').select('id,buyer_id,seller_id,status,is_official,is_dropship,stripe_account_id,stripe_session_id,stripe_payment_intent_id,payment_livemode,amount_cents,fee_cents')
      .eq('id', id).eq('buyer_id', user.id).in('status', paidOrderStatuses).maybeSingle();
    if (error) throw error;
    if(!data)return new Response(null,{status:404,headers});
    if(data.payment_livemode===false&&data.is_official===false&&data.is_dropship===false&&
      data.stripe_payment_intent_id&&data.stripe_session_id===null&&winnerAuctionPreview(process.env)){
      const {data:binding,error:bindingError}=await client.rpc('soldkicks_winner_order_receipt_qa',{
        p_order:id,p_buyer:user.id,
      });
      if(bindingError)throw bindingError;
      if(binding){
        const sandboxKey=process.env.SOLDKICKS_CONNECT_SANDBOX_KEY;
        if(!sandboxKey||!process.env.SOLDKICKS_CONNECT_SANDBOX_SELLER)return new Response(null,{status:404,headers});
        const sellerStripe=new Stripe(sandboxKey,{timeout:7000,maxNetworkRetries:0});
        const receipt=await retrieveSandboxWinnerReceipt({
          order:data,viewerId:user.id,configuredSeller:process.env.SOLDKICKS_CONNECT_SANDBOX_SELLER,binding,
          retrieve:sellerStripe.paymentIntents.retrieve.bind(sellerStripe.paymentIntents),
        });
        return receipt?new Response(null,{status:303,headers:{...headers,Location:receipt}}):new Response(null,{status:404,headers});
      }
    }
    const mode=orderStripeMode(data);
    const billing=stripeForMode(mode);
    if(data.stripe_payment_intent_id){
      const intent=await billing.paymentIntents.retrieve(data.stripe_payment_intent_id,{expand:['latest_charge']});
      const charge=intent.latest_charge;
      if(intent.metadata.soldkicks_auto_order_id===id&&intent.status==='succeeded'&&intent.livemode===data.payment_livemode&&
        intent.amount_received===data.amount_cents&&charge&&typeof charge==='object'&&charge.receipt_url)
        return new Response(null,{status:303,headers:{...headers,Location:charge.receipt_url}});
      return new Response(null,{status:404,headers});
    }
    if (!data?.stripe_session_id) return new Response(null, {status: 404, headers});

    const session = await billing.checkout.sessions.retrieve(data.stripe_session_id, {
      expand: ['payment_intent.latest_charge'],
    });
    const intent = session.payment_intent;
    const charge = typeof intent === 'object' ? intent?.latest_charge : null;
    if (session.livemode === mode && session.mode === 'payment' && session.currency === 'usd' && session.metadata?.order_id === id && session.payment_status === 'paid' &&
      session.amount_total === data.amount_cents && charge && typeof charge === 'object' && charge.receipt_url) {
      return new Response(null, {status: 303, headers: {...headers, Location: charge.receipt_url}});
    }
  } catch {
    // Keep the buyer on their order when Stripe is temporarily unavailable.
  }
  return new Response(null, {status: 303, headers: {...headers, Location: new URL('/orders/' + id + '?receipt=unavailable', request.url).href}});
}
