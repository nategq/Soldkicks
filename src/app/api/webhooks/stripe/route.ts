import {notifyMarketplace} from '@/lib/marketplace-notifications';
import {notifyOrder} from '@/lib/email';
import {notifySellerReady} from '@/lib/seller-ready-email';
import {enteredLiveSellerReady} from '@/lib/seller-ready-email-policy';
import {recordRefund} from '@/lib/order-refund';
import {handleOfficialLiveWebhook} from '@/lib/official-live-webhook';
import {officialPayment,syncOfficialPayment} from '@/lib/official-payment';
import Stripe from 'stripe';
import {isLiveSellerStatusEvent,stripeWebhookSecrets} from '@/lib/stripe-environment';
import {syncWinnerIntent} from '@/lib/live-auction-payment';
import {syncStorefrontCheckout,syncStorefrontIntent} from '@/lib/storefront-settlement';
import {storefrontSettlementEnabled} from '@/lib/storefront-preview-policy';
import {admin,stripe,stripeForMode,sellerReady} from '@/lib/server';

export async function POST(request:Request) {
  const body=await request.text();
  const signature=request.headers.get('stripe-signature');
  if(!signature) return new Response('Invalid signature',{status:400});
  let event:Stripe.Event|undefined;
  for(const {live,connect,secret} of stripeWebhookSecrets(process.env)){
    if(!secret) continue;
    try {
      const signed=Stripe.webhooks.constructEvent(body,signature,secret);
      if(signed.livemode!==live || Boolean(signed.account)!==connect)
        return new Response('Incorrect Stripe scope or mode',{status:400});
      // Direct Charges: independent-seller checkout/winner/refund/dispute
      // events arrive Connect-scoped (event.account = seller). Accept only
      // the types this route reconciles, and only with SoldKicks order
      // metadata where the object carries it; everything else is rejected.
      const connectObject=signed.data.object as {metadata?:Record<string,string>|null};
      const connectOrderEvent=[
        'checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.expired',
        'payment_intent.succeeded','payment_intent.payment_failed','payment_intent.processing','payment_intent.canceled',
        'refund.created','refund.updated','refund.failed','charge.refunded','charge.dispute.created','charge.dispute.closed',
      ].includes(signed.type)&&Boolean(connectObject.metadata?.order_id||connectObject.metadata?.soldkicks_auto_order_id||connectObject.metadata?.soldkicks_order_id);
      if(connect && !(signed.type==='account.updated' && signed.account===signed.data.object.id ||
          connectOrderEvent ||
          (signed.type==='payout.paid' || signed.type==='payout.failed')))
        return new Response('Incorrect Connect event',{status:400});
      event=signed;
      break;
    } catch { /* Try the next configured endpoint secret. */ }
  }
  if(!event) return new Response('Invalid signature',{status:400});
  try {
    const liveSellerStatus=isLiveSellerStatusEvent(process.env,event);
    if(!liveSellerStatus && event.livemode!==(process.env.STRIPE_MODE==='live')){
      if(!event.livemode||event.account)return new Response('Incorrect Stripe mode',{status:400});
      // Continue reconciling previously issued Official sessions even if new checkout is paused.
      await handleOfficialLiveWebhook(event);
      return Response.json({received:true});
    }
    if(!event.livemode&&!event.account&&storefrontSettlementEnabled(process.env)){
      if((event.type==='checkout.session.completed'||event.type==='checkout.session.expired'||event.type==='checkout.session.async_payment_succeeded')
        &&event.data.object.metadata?.purpose==='soldkicks_storefront_preview_recovery'){
        await syncStorefrontCheckout(event.data.object.id);
        return Response.json({received:true});
      }
      if((event.type==='payment_intent.succeeded'||event.type==='payment_intent.payment_failed'
        ||event.type==='payment_intent.processing'||event.type==='payment_intent.canceled')
        &&event.data.object.metadata?.soldkicks_storefront_attempt){
        await syncStorefrontIntent(event.data.object.id);
        return Response.json({received:true});
      }
    }
    const billing=liveSellerStatus?stripeForMode(true):stripe();
    const client=admin();
    if (event.type==='checkout.session.completed' || event.type==='checkout.session.async_payment_succeeded') {
      const session=event.data.object;
      if (session.mode==='payment' && session.payment_status==='paid' && session.metadata?.order_id) {
        if(session.livemode&&session.metadata.official_shipping_digest){
          await handleOfficialLiveWebhook(event);
          return Response.json({received:true});
        }
        const legacy=session as typeof session & {shipping_details?: Stripe.Checkout.Session.CollectedInformation.ShippingDetails};
        const shipping=session.collected_information?.shipping_details ?? legacy.shipping_details ?? null;
        if (session.currency!=='usd') throw new Error('Unexpected order currency');
        const order=await client.from('orders').select('is_official,payment_livemode,status').eq('id',session.metadata.order_id).single();
        if(order.error) throw order.error;
        if(order.data.payment_livemode!==null && order.data.payment_livemode!==event.livemode) throw new Error('Order payment mode mismatch');
        const fields={
          p_order:session.metadata.order_id,p_session:session.id,p_amount:session.amount_total,
          p_shipping:shipping,p_buyer_name:session.customer_details?.name ?? shipping?.name ?? null,
          p_email:session.customer_details?.email ?? session.customer_email ?? null,
        };
        if(order.data.is_official){
          if(typeof session.payment_intent!=='string') throw new Error('Missing official payment intent');
          const payment=await officialPayment(billing,session.payment_intent);
          if(!payment || payment.orderId!==session.metadata.order_id || payment.intent.livemode!==session.livemode ||
             payment.intent.status!=='succeeded' || payment.intent.amount_received!==session.amount_total || payment.intent.metadata.official_shipping_digest) {
            throw new Error('Official payment mismatch');
          }
          const completed=await client.rpc('complete_official_checkout',{
            ...fields,p_intent:payment.intent.id,p_livemode:event.livemode,p_processing_fee:payment.fee,p_refunded:payment.refunded,
          });
          if(completed.error) throw completed.error;
          if(completed.data) await notifyOrder(fields.p_order,'purchase');
        }else{
          const {error}=await client.rpc('complete_order_checkout',fields);
          if(error) throw error;
          if(['pending','paid'].includes(order.data.status))await notifyOrder(fields.p_order,'purchase');
        }
      }
    }
    if((event.type==='payment_intent.succeeded'||event.type==='payment_intent.payment_failed'||event.type==='payment_intent.processing'||event.type==='payment_intent.canceled')
      &&event.data.object.metadata?.soldkicks_auto_order_id){
      const intent=await billing.paymentIntents.retrieve(event.data.object.id,{},
        event.account?{stripeAccount:event.account}:undefined);
      await syncWinnerIntent(intent);
      return Response.json({received:true});
    }
    if (event.type==='payment_intent.payment_failed') {
      const intent=event.data.object;
      const orderId=intent.metadata.soldkicks_order_id;
      if (orderId && intent.status==='requires_payment_method' && intent.last_payment_error) {
        const order=await client.from('orders').select('stripe_session_id').eq('id',orderId).maybeSingle();
        if(order.error) throw order.error;
        if(order.data?.stripe_session_id){
          const session=await billing.checkout.sessions.retrieve(order.data.stripe_session_id,{expand:['payment_intent']},
            event.account?{stripeAccount:event.account}:undefined);
          const current=session.payment_intent;
          if(session.mode==='payment' && session.livemode===event.livemode && session.payment_status==='unpaid' &&
             session.metadata?.order_id===orderId && typeof current==='object' && current?.id===intent.id &&
             current.status==='requires_payment_method' && current.last_payment_error){
            const {error}=await client.rpc('record_live_payment_decline',{
              p_order:orderId,p_session:session.id,p_livemode:event.livemode,
            });
            if(error) throw error;
          }
        }
      }
    }
    if (event.type==='checkout.session.expired' && event.data.object.mode==='payment' && event.data.object.metadata?.order_id) {
      const session=event.data.object;
      const {error}=await client.from('orders').update({status:'expired'}).eq('id',session.metadata?.order_id).eq('status','pending')
        .or('stripe_session_id.is.null,stripe_session_id.eq.'+session.id);
      if (error) throw error;
    }
    if (event.type==='setup_intent.succeeded' || event.type==='payment_method.attached' || event.type==='payment_method.detached') {
      const object=event.data.object;
      const previous=event.type==='payment_method.detached'?event.data.previous_attributes?.customer:null;
      const customer=previous || object.customer;
      const id=typeof customer==='string'?customer:customer?.id;
      if (id) {
        const methods=await billing.paymentMethods.list({customer:id,type:'card',limit:1});
        const {error}=await client.from('marketplace_profiles').update({has_payment_method:methods.data.length>0}).eq('stripe_customer_id',id);
        if (error) throw error;
      }
    }
    if (event.type==='refund.updated' || event.type==='refund.failed' || event.type==='refund.created') {
      const refund=await billing.refunds.retrieve(event.data.object.id,{},
        event.account?{stripeAccount:event.account}:undefined);
      const id=refund.metadata?.order_id;
      if (id) {
        const linked=await client.from('refund_cases').select('order_id').eq('order_id',id).eq('refund_id',refund.id).maybeSingle();
        if (linked.error) throw linked.error;
        if (linked.data) await recordRefund(id,refund);
      }
    }
    // Official charges live on the platform, so their events carry no
    // event.account. Direct-charge refund events are Connect-scoped and
    // were reconciled above; looking their intent up on the platform
    // would throw resource_missing and make Stripe retry forever.
    if (!event.account && (event.type==='charge.refunded' || event.type==='charge.updated' || event.type==='refund.updated' ||
        event.type==='refund.created' || event.type==='refund.failed' || event.type==='payment_intent.succeeded')) {
      const object=event.data.object;
      const intent='payment_intent' in object?object.payment_intent:object.id;
      if(typeof intent==='string' && (event.type!=='payment_intent.succeeded' || event.data.object.metadata?.official_order_id)){
        const payment=await officialPayment(billing,intent);
        if(payment) await syncOfficialPayment(payment);
      }
    }
    const recentMarketplaceEvent=event.created>=Math.floor(Date.now()/1000)-3600;
    if (recentMarketplaceEvent && event.account && event.livemode && (event.type==='payout.paid'||event.type==='payout.failed')) {
      const payout=event.data.object;
      const paid=event.type==='payout.paid';
      if(payout.status===(paid?'paid':'failed')){
        const {data:profile,error}=await client.from('marketplace_profiles').select('id')
          .eq('stripe_account_id',event.account).maybeSingle();
        if(error)throw error;
        if(profile && await notifyMarketplace({
          userId:profile.id,eventId:payout.id,kind:paid?'payout-paid':'payout-failed',
          subject:paid?'Your SoldKicks payout was sent':'A SoldKicks payout needs attention',
          title:paid?'Stripe sent your payout':'Stripe could not complete your payout',
          message:paid?'Visit your seller dashboard to review your Stripe payout status.':'Sign in to check your payout settings and Stripe’s next steps.',
          href:'/sell',cta:'Open Orders & Payouts',
        })==='retry')throw new Error('Payout notification needs retry');
      }
    }
    if (event.type==='account.updated') {
      const connected=await billing.accounts.retrieve(event.data.object.id);
      const ready=sellerReady(connected);
      const {data:profile,error}=await client.from('marketplace_profiles').update({seller_verified:ready})
        .eq('stripe_account_id',connected.id).eq('id',connected.metadata?.profile_id || '00000000-0000-0000-0000-000000000000')
        .select('id').maybeSingle();
      if (error) throw error;
      if (profile && ready && event.account &&
          enteredLiveSellerReady(event.livemode,event.data.object,event.data.previous_attributes)) {
        await notifySellerReady(client,profile.id);
      }else if(profile && !ready && recentMarketplaceEvent && event.account && event.livemode && event.data.previous_attributes &&
        (typeof event.data.previous_attributes.payouts_enabled==='boolean'&&event.data.previous_attributes.payouts_enabled!==connected.payouts_enabled ||
         typeof event.data.previous_attributes.charges_enabled==='boolean'&&event.data.previous_attributes.charges_enabled!==connected.charges_enabled) &&
        event.data.object.payouts_enabled===connected.payouts_enabled && event.data.object.charges_enabled===connected.charges_enabled) {
        if(await notifyMarketplace({userId:profile.id,eventId:event.id,kind:'stripe-status',
          subject:'Your SoldKicks Stripe status changed',title:'An update to your seller account',
          message:'Sign in to check your current Stripe Connect and payout status.',href:'/sell',cta:'View seller status'})==='retry')
          throw new Error('Stripe status notification needs retry');
      }
    }
    return Response.json({received:true});
  } catch (error) {
    console.error(error);
    return new Response('Retry event',{status:500});
  }
}
