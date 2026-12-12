import 'server-only';
import type Stripe from 'stripe';
import {admin,RequestError,requireMarketplaceAccess} from './server';
import {matchesOrdinarySeller,ordinaryAccountIncludes,ordinarySellerReady} from './ordinary-buy-now-payments';
import {ordinaryAccountId,ordinaryTermsVersion} from './ordinary-buy-now-onboarding';

const sellerFields='user_id,stripe_account_id,terms_version,accepted_at,livemode,ready';
const table='ordinary_buy_now_sellers';
type OrdinarySellerBinding={
  user_id:string;
  stripe_account_id:string|null;
  terms_version:string;
  accepted_at:string;
  livemode:boolean;
  ready:boolean;
};

export async function findOrdinarySellerBinding(userId:string,livemode:boolean) {
  const {data,error}=await admin().from(table).select(sellerFields).eq('user_id',userId).maybeSingle();
  if(error)throw error;
  if(data&&(data.livemode!==livemode||data.terms_version!==ordinaryTermsVersion))
    throw new RequestError('This seller enrollment needs a support review.',409);
  return data as OrdinarySellerBinding|null;
}

export async function ordinaryEnrollmentStatus(userId:string,livemode:boolean) {
  const binding=await findOrdinarySellerBinding(userId,livemode);
  return binding?.stripe_account_id&&ordinaryAccountId.test(binding.stripe_account_id)&&binding.ready
    ?'verified':binding?'requirements_pending':'not_started';
}

export async function reserveOrdinarySellerBinding(userId:string,livemode:boolean) {
  const {error}=await admin().from(table).upsert({
    user_id:userId,livemode,terms_version:ordinaryTermsVersion,accepted_at:new Date().toISOString(),
  },{onConflict:'user_id',ignoreDuplicates:true});
  if(error)throw error;
  const binding=await findOrdinarySellerBinding(userId,livemode);
  if(!binding)throw new RequestError('Seller enrollment could not be saved.',503);
  return binding;
}

export async function bindOrdinarySellerAccount(binding:OrdinarySellerBinding,account:Awaited<ReturnType<Stripe['v2']['core']['accounts']['retrieve']>>) {
  if(!ordinaryAccountId.test(account.id)||!matchesOrdinarySeller(account,binding.user_id,binding.livemode))
    throw new RequestError('Stripe returned an unexpected seller account.',503);
  const {data,error}=await admin().from(table).update({stripe_account_id:account.id,ready:false})
    .eq('user_id',binding.user_id).eq('livemode',binding.livemode)
    .eq('terms_version',ordinaryTermsVersion).is('stripe_account_id',null).select(sellerFields).maybeSingle();
  if(error)throw error;
  const saved=(data as OrdinarySellerBinding|null)??await findOrdinarySellerBinding(binding.user_id,binding.livemode);
  if(saved?.stripe_account_id!==account.id)
    throw new RequestError('Seller enrollment has changed. Try again or contact support.',409);
  return saved;
}

export async function findOrdinarySellerByAccount(accountId:string,livemode:boolean) {
  if(!ordinaryAccountId.test(accountId))return null;
  const {data,error}=await admin().from(table).select(sellerFields).eq('stripe_account_id',accountId)
    .eq('livemode',livemode).eq('terms_version',ordinaryTermsVersion).maybeSingle();
  if(error)throw error;
  return data as OrdinarySellerBinding|null;
}

export async function reconcileOrdinarySeller(binding:OrdinarySellerBinding,stripe:Pick<Stripe,'v2'>) {
  if(!binding.stripe_account_id||!ordinaryAccountId.test(binding.stripe_account_id))
    return {account:null,ready:false};
  const account=await stripe.v2.core.accounts.retrieve(binding.stripe_account_id,{include:[...ordinaryAccountIncludes]});
  if(account.id!==binding.stripe_account_id)throw new RequestError('Unexpected seller account.',503);
  const matching=matchesOrdinarySeller(account,binding.user_id,binding.livemode);
  const ready=matching&&ordinarySellerReady(account,binding.user_id,binding.livemode);
  // Only readiness is mutable. Account identity and the terms record do not
  // change when an account event is delivered again or arrives out of order.
  const {data,error}=await admin().from(table).update({ready})
    .eq('user_id',binding.user_id).eq('livemode',binding.livemode)
    .eq('stripe_account_id',account.id).eq('terms_version',ordinaryTermsVersion)
    .select('user_id').maybeSingle();
  if(error)throw error;
  if(!data)throw new RequestError('Seller enrollment is unavailable.',409);
  return {account:matching?account:null,ready};
}

export async function requireOrdinaryTradingUser(userId:string) {
  await requireMarketplaceAccess(userId,true);
  const {data,error}=await admin().from('marketplace_profiles').select('id').eq('id',userId).maybeSingle();
  if(error)throw error;
  if(data?.id!==userId)throw new RequestError('Complete your marketplace profile first.',409);
}
