import {z} from 'zod';
import Stripe from 'stripe';
import {auctionTerminalDrainScope,readDirectWinnerStripeReceipt} from '../../../../lib/soldkicks-live-direct-auction-terminal-entry.mjs';
import {admin, stripeForMode, viewer} from '@/lib/server';
import {checkoutStripeAccount,directFirst} from '@/lib/checkout-routing';
import {orderStripeMode} from '@/lib/official-checkout-policy';
import {paidOrderStatuses} from '@/lib/orders';
import {soldKicksBuyerReceiptPdf,soldKicksReceiptRecord} from '@/lib/soldkicks-buyer-receipt.mjs';
import {readMultiSellerOrderEvidenceKey} from '@/lib/soldkicks-multi-seller-order-evidence-http.mjs';
import {multiSellerOrderEvidenceRuntime} from '@/lib/soldkicks-multi-seller-order-evidence-runtime';

export async function GET(request: Request, {params}: {params: Promise<{id: string}>}) {
  const user = await viewer();
  const {id} = await params;
  const headers = {'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer'};
  if (!user || !z.uuid().safeParse(id).success) return new Response(null, {status: 404, headers});

  if(new URL(request.url).searchParams.get('format')==='pdf')return downloadReceipt(id,user.id,headers);

  try {
    const {data, error} = await admin().from('orders').select('stripe_session_id,stripe_payment_intent_id,payment_livemode,amount_cents,is_official,stripe_account_id')
      .eq('id', id).eq('buyer_id', user.id).in('status', paidOrderStatuses).maybeSingle();
    if (error) throw error;
    if(!data)return new Response(null,{status:404,headers});
    const multiSellerKey=readMultiSellerOrderEvidenceKey();
    if(multiSellerKey&&data.payment_livemode===true&&data.stripe_payment_intent_id&&!data.stripe_session_id&&
      user.email_confirmed_at&&user.is_anonymous===false){
      const proof=await multiSellerOrderEvidenceRuntime.observe({key:multiSellerKey,orderId:id,
        viewer:{id:user.id,emailVerified:true,isAnonymous:false},
        receiptFor:{intentId:data.stripe_payment_intent_id,amountCents:data.amount_cents}});
      if((proof?.state==='captured'||proof?.state==='refunded')&&'location' in proof&&typeof proof.location==='string')
        return new Response(null,{status:303,headers:{...headers,Location:proof.location}});
      if(proof?.state==='manual_review')return new Response(null,{status:404,headers});
    }
    const drain=auctionTerminalDrainScope(process.env);
    if(drain&&data.payment_livemode===true&&data.stripe_payment_intent_id&&!data.stripe_session_id){
      const privateProof=await admin().rpc('soldkicks_auction_buyer_receipt_evidence',{p_order:id,p_buyer:user.id});
      if(privateProof.error)return new Response(null,{status:404,headers});
      if(privateProof.data){
        const location=await readDirectWinnerStripeReceipt({
          stripe:new Stripe(drain.key,{timeout:8000,maxNetworkRetries:0}),platformId:drain.platform,
          evidence:privateProof.data,expectedAmount:data.amount_cents,expectedIntent:data.stripe_payment_intent_id,
        });
        return location?new Response(null,{status:303,headers:{...headers,Location:location}})
          :new Response(null,{status:404,headers});
      }
    }
    const mode=orderStripeMode(data);
    const billing=stripeForMode(mode);
    // Direct charge: independent-seller intents/sessions live on the
    // seller's connected account; official/legacy orders fall back to
    // the platform context (resource_missing only).
    const sellerAccount=checkoutStripeAccount({is_official:data.is_official,stripe_account_id:data.stripe_account_id??''});
    if(data.stripe_payment_intent_id){
      const {value:intent}=await directFirst(sellerAccount,
        options=>billing.paymentIntents.retrieve(data.stripe_payment_intent_id!,{expand:['latest_charge']},options));
      const charge=intent.latest_charge;
      if(intent.metadata.soldkicks_auto_order_id===id&&intent.status==='succeeded'&&intent.livemode===data.payment_livemode&&
        intent.amount_received===data.amount_cents&&charge&&typeof charge==='object'&&charge.receipt_url)
        return new Response(null,{status:303,headers:{...headers,Location:charge.receipt_url}});
      return new Response(null,{status:404,headers});
    }
    if (!data?.stripe_session_id) return new Response(null, {status: 404, headers});

    const {value:session} = await directFirst(sellerAccount,
      options=>billing.checkout.sessions.retrieve(data.stripe_session_id!, {
        expand: ['payment_intent.latest_charge'],
      }, options));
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
