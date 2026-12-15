import {z} from 'zod';
import {viewer,RequestError} from '@/lib/server';
import {readLimitedCarrierBody} from '@/lib/marketplace-preview-carrier';
import {ordinaryConfig,ordinaryRuntime} from '@/lib/ordinary-buy-now-runtime';
import {expressEnrollmentParams} from '@/lib/ordinary-buy-now-payments';
import {
  ordinaryEnrollmentRetryAllowed,ordinaryHostedOnboardingLink,ordinaryOnboardRoute,ordinarySellerPage,ordinaryTermsVersion,
} from '@/lib/ordinary-buy-now-onboarding';
import {
  bindOrdinarySellerAccount,findOrdinarySellerBinding,reconcileOrdinarySeller,
  requireOrdinaryTradingUser,reserveOrdinarySellerBinding,
} from '@/lib/ordinary-buy-now-seller';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store'};
const json=(value:unknown,status=200)=>Response.json(value,{status,headers});
const accept=z.object({termsVersion:z.literal(ordinaryTermsVersion),country:z.literal('US')}).strict();

async function context(request:Request){
  const config=ordinaryConfig();
  if(new URL(request.url).origin!==config.origin)throw new RequestError('Seller enrollment unavailable.',404);
  if(request.method==='POST'&&request.headers.get('origin')!==config.origin)
    throw new RequestError('Invalid request origin.',403);
  const user=await viewer();
  if(!user)throw new RequestError('Log in to continue.',401);
  if(user.is_anonymous!==false||!user.email_confirmed_at)
    throw new RequestError('Verify your SoldKicks email to continue.',403);
  await requireOrdinaryTradingUser(user.id);
  return {config,user};
}
function failure(error:unknown){
  return error instanceof RequestError?json({error:error.message},error.status):
    json({error:'Seller enrollment could not be checked. Please try again.'},503);
}

export async function GET(request:Request){
  try{
    const {config,user}=await context(request);
    const returning=new URL(request.url).searchParams.get('return')==='1';
    const binding=await findOrdinarySellerBinding(user.id,config.livemode);
    if(!binding?.stripe_account_id)return json({state:binding?'requirements_pending':'not_started'});
    if(binding.stripe_account_id===config.platformId)throw new RequestError("Unexpected seller account.",503);
    const {stripe}=await ordinaryRuntime();
    const checked=await reconcileOrdinarySeller(binding,stripe);
    if(returning)return new Response(null,{status:303,headers:{...headers,Location:config.origin+ordinarySellerPage+'?returned=1'}});
    return json({state:checked.ready?'verified':'requirements_pending'});
  }catch(error){return failure(error);}
}

export async function POST(request:Request){
  try{
    const {config,user}=await context(request);
    const raw=await readLimitedCarrierBody(request,2048);
    const consent=raw&&accept.safeParse(JSON.parse(raw.toString('utf8')));
    if(!consent||!consent.success)throw new RequestError('Confirm the current Seller Agreement and United States eligibility.',400);

    const {stripe,platformId}=await ordinaryRuntime();
    let binding=await reserveOrdinarySellerBinding(user.id,config.livemode);
    if(!binding.stripe_account_id){
      if(!ordinaryEnrollmentRetryAllowed(binding.accepted_at))
        throw new RequestError('Contact support to reconcile an unfinished Stripe enrollment.',409);
      const created=await stripe.v2.core.accounts.create(expressEnrollmentParams(user.id,user.email??''),{
        idempotencyKey:'sk-ordinary-express-v2-direct-'+(config.livemode?'live-':'test-')+user.id,
      });
      if(created.id===platformId)throw new RequestError('Unexpected seller account.',503);
      binding=await bindOrdinarySellerAccount(binding,created);
    }
    if(binding.stripe_account_id===platformId)throw new RequestError('Unexpected seller account.',503);
    const {account,ready}=await reconcileOrdinarySeller(binding,stripe);
    if(!account)throw new RequestError('This Stripe account cannot be used for ordinary selling.',409);
    if(ready)return json({state:'verified'});
    const link=await stripe.v2.core.accountLinks.create({account:account.id,use_case:{type:'account_onboarding',account_onboarding:{
      refresh_url:config.origin+ordinarySellerPage+'?expired=1',
      return_url:config.origin+ordinaryOnboardRoute+'?return=1',
    }}});
    const url=link.account===account.id&&link.livemode===config.livemode&&ordinaryHostedOnboardingLink(link.url);
    if(!url)throw new RequestError('Stripe did not return a trusted onboarding link.',503);
    return json({state:'requirements_pending',url});
  }catch(error){
    return error instanceof SyntaxError?json({error:'Invalid request data.'},400):failure(error);
  }
}
