import {z} from 'zod';
import {account,admin,endpoint,origin,stripe,viewer,RequestError} from '@/lib/server';

export const POST=endpoint(async request=>{
  const profile=await account();
  const {action}=z.object({action:z.enum(['seller','card'])}).parse(await request.json());
  const billing=stripe();
  const client=admin();
  if (action==='seller') {
    let id=profile.stripe_account_id;
    const previous=id;
    // Match stripe(): only an explicit live mode selects live behavior.
    const testMode=process.env.STRIPE_MODE!=='live';
    if (id) {
      try {
        const existing=await billing.accounts.retrieve(id);
        if(existing.metadata?.profile_id!==profile.id) throw new RequestError('Seller account does not match this profile. Contact support.',409);
      } catch(error) {
        const e=error as {code?:string;statusCode?:number};
        if(!testMode||profile.seller_verified||(e.code!=='resource_missing'&&e.code!=='account_invalid'&&e.statusCode!==404)) throw error;
        id=null;
      }
    }
    if (!id) {
      const connected=await billing.accounts.create({
        ...(testMode ? {
          controller:{
            fees:{payer:'application'},
            losses:{payments:'stripe'},
            requirement_collection:'stripe',
            stripe_dashboard:{type:'express'},
          },
        } as const : {type:'express'} as const),
        country:'US',
        capabilities:{card_payments:{requested:true},transfers:{requested:true}},
        metadata:{profile_id:profile.id},
      },{idempotencyKey:(testMode?'seller-test-controller-':'seller-')+profile.id+(previous?'-replace-'+previous:'')}).catch((error:unknown)=>{
        const e=error as {type?:string;code?:string;message?:string;requestId?:string};
        console.error('Seller account creation failed',{testMode,type:e.type,code:e.code,message:e.message,requestId:e.requestId});
        throw new RequestError('Stripe seller account creation failed. Contact support with the Stripe request reference: '+(e.requestId||'unavailable'),503);
      });
      id=connected.id;
      const {error}=await client.from('marketplace_profiles').update({stripe_account_id:id,seller_verified:false}).eq('id',profile.id);
      if (error) throw error;
    }
    const link=await billing.accountLinks.create({account:id,type:'account_onboarding',refresh_url:origin()+'/profile',return_url:origin()+'/api/stripe/onboard'});
    return {url:link.url};
  }
  let customer=profile.stripe_customer_id;
  if (!customer) {
    customer=(await billing.customers.create({metadata:{profile_id:profile.id}},{idempotencyKey:'buyer-'+profile.id})).id;
    const {error}=await client.from('marketplace_profiles').update({stripe_customer_id:customer}).eq('id',profile.id);
    if (error) throw error;
  }
  const session=await billing.checkout.sessions.create({customer,mode:'setup',currency:'usd',allowed_payment_method_types:['card'],
    success_url:origin()+'/profile?card=complete',cancel_url:origin()+'/profile'});
  return {url:session.url};
});

export async function GET() {
  if (!(await viewer())) return Response.redirect(origin()+'/login',303);
  const profile=await account();
  if (profile.stripe_account_id) {
    const seller=await stripe().accounts.retrieve(profile.stripe_account_id);
    if (seller.metadata?.profile_id !== profile.id) {
      return new Response('Seller account does not match this profile.',{status:409});
    }
    const {error}=await admin().from('marketplace_profiles')
      .update({seller_verified:seller.charges_enabled && seller.payouts_enabled})
      .eq('id',profile.id).eq('stripe_account_id',seller.id);
    if (error) throw error;
  }
  return Response.redirect(origin()+'/profile',303);
}
