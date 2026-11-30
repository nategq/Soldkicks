import {z} from 'zod';
import {account,admin,endpoint,origin,stripe,viewer} from '@/lib/server';

export const POST=endpoint(async request=>{
  const profile=await account();
  const {action}=z.object({action:z.enum(['seller','card'])}).parse(await request.json());
  const billing=stripe();
  const client=admin();
  if (action==='seller') {
    let id=profile.stripe_account_id;
    if (!id) {
      const connected=await billing.accounts.create({type:'express',country:'US',capabilities:{card_payments:{requested:true},transfers:{requested:true}},metadata:{profile_id:profile.id}},
        {idempotencyKey:'seller-'+profile.id});
      id=connected.id;
      const {error}=await client.from('marketplace_profiles').update({stripe_account_id:id}).eq('id',profile.id);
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
