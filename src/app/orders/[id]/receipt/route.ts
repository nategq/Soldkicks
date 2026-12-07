import Stripe from 'stripe';
import {z} from 'zod';
import {admin, stripeForMode, viewer} from '@/lib/server';
import {orderStripeMode} from '@/lib/official-checkout-policy';
import {paidOrderStatuses} from '@/lib/orders';
import {winnerAuctionPreview} from '@/lib/seller-direct-auction-winner-charge.mjs';
import {retrieveSandboxWinnerReceipt} from '@/lib/seller-direct-auction-winner-receipt.mjs';
import {soldKicksBuyerReceiptPdf,soldKicksReceiptRecord} from '@/lib/soldkicks-buyer-receipt.mjs';

export async function GET(request: Request, {params}: {params: Promise<{id: string}>}) {
  const user = await viewer();
  const {id} = await params;
  const headers = {'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer'};
  if (!user || !z.uuid().safeParse(id).success) return new Response(null, {status: 404, headers});

  if(new URL(request.url).searchParams.get('format')==='pdf')return downloadReceipt(id,user.id,headers);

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

async function downloadReceipt(id:string,buyerId:string,headers:Record<string,string>){
  const unavailable=()=>new Response('This SoldKicks PDF is unavailable. You can use the existing Stripe receipt from your order.',{
    status:409,headers:{...headers,'Content-Type':'text/plain; charset=utf-8','X-Content-Type-Options':'nosniff'},
  });
  try{
    const client=admin();
    const {data:order,error}=await client.from('orders').select(
      'id,buyer_id,seller_id,status,listing_id,created_at,is_official,amount_cents,payment_livemode,stripe_session_id,stripe_payment_intent_id,sneaker_title,sneaker_size,sneaker_size_system,listing_apparel_size',
    ).eq('id',id).eq('buyer_id',buyerId).in('status',paidOrderStatuses).maybeSingle();
    if(error)return unavailable();
    if(!order)return new Response(null,{status:404,headers});
    const record=soldKicksReceiptRecord({order,orderId:id,buyerId});
    if(!record)return unavailable();
    // Both reads are scoped to the already-authorized order. Details are optional;
    // shop costs, payment credentials and personal shipping data are never read.
    const [claim,official]=await Promise.all([
      client.from('refund_cases').select('status').eq('order_id',id).maybeSingle(),
      record.official?client.from('official_order_details').select('refunded_cents').eq('order_id',id).maybeSingle():null,
    ]);
    const pdf=soldKicksBuyerReceiptPdf(record,{
      caseStatus:claim.error?undefined:claim.data?.status,
      officialRefundedCents:official?.error?undefined:official?.data?.refunded_cents,
    });
    return new Response(pdf,{
      headers:{...headers,'Content-Type':'application/pdf','X-Content-Type-Options':'nosniff',
        'Content-Disposition':'attachment; filename="soldkicks-receipt-'+id+'.pdf"'},
    });
  }catch{return unavailable();}
}
