import {admin,stripe} from '@/lib/server';

export async function buyerCard(profile:{id:string;stripe_customer_id:string|null;has_payment_method:boolean}){
  const customer=profile.stripe_customer_id;
  const verified=customer?Boolean((await stripe().paymentMethods.list({customer,type:'card',limit:1})).data.length):false;
  if(verified!==profile.has_payment_method){
    const query=admin().from('marketplace_profiles').update({has_payment_method:verified}).eq('id',profile.id);
    const {error}=await (customer?query.eq('stripe_customer_id',customer):query.is('stripe_customer_id',null));
    if(error) throw error;
  }
  return verified?customer:null;
}
