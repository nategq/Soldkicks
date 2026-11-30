import {z} from 'zod';
import {account,admin,endpoint,origin,stripe} from '@/lib/server';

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
    const link=await billing.accountLinks.create({account:id,type:'account_onboarding',refresh_url:origin()+'/profile',return_url:origin()+'/profile'});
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
