import {z} from 'zod';
import {liveBidShipping,startLiveCardSetup} from '@/lib/live-auction-payment';
import {account,admin,endpoint,origin,stripe,viewer,RequestError,syncSeller} from '@/lib/server';

export const POST=endpoint(async request=>{
  const profile=await account();
  const parsed=z.union([z.object({action:z.enum(['seller','card','payouts']),returnRoomId:z.uuid().optional()}).strict(),
    z.object({action:z.literal('live_card'),returnRoomId:z.uuid().optional(),consent:z.literal(true),shipping:liveBidShipping}).strict(),
  ]).parse(await request.json());
  if(parsed.action==='live_card')return {url:await startLiveCardSetup(profile,parsed.shipping,parsed.returnRoomId)};
  const {action,returnRoomId}=parsed;
  const billing=stripe();
  const client=admin();
  if (action==='payouts') {
    const seller=await syncSeller();
    if(!seller.seller_verified || !seller.stripe_account_id) throw new RequestError('Complete seller verification first',403);
    const link=await billing.accounts.createLoginLink(seller.stripe_account_id);
    return {url:link.url};
  }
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
    const link=await billing.accountLinks.create({account:id,type:'account_onboarding',refresh_url:origin()+'/profile?view=seller',return_url:origin()+'/api/stripe/onboard'});
    return {url:link.url};
  }
  let customer=profile.stripe_customer_id;
  if (!customer) {
    customer=(await billing.customers.create({metadata:{profile_id:profile.id}},{idempotencyKey:'buyer-'+profile.id})).id;
    const {error}=await client.from('marketplace_profiles').update({stripe_customer_id:customer}).eq('id',profile.id);
    if (error) throw error;
  }
  const returnPath=returnRoomId?'/live/'+returnRoomId:'/profile';
  const session=await billing.checkout.sessions.create({customer,mode:'setup',currency:'usd',allowed_payment_method_types:['card'],
    success_url:origin()+returnPath+(returnRoomId?'?card=complete':'?view=settings&card=complete'),cancel_url:origin()+returnPath+(returnRoomId?'':'?view=settings')});
  return {url:session.url};
});

export async function GET() {
  if (!(await viewer())) return Response.redirect(origin()+'/login',303);
  await syncSeller();
  return Response.redirect(origin()+'/profile?view=seller',303);
}
