import 'server-only';
import type {User} from '@supabase/supabase-js';
import {admin,requireMarketplaceAccess} from '@/lib/server';
import {openSellerOnboardingActor,openSellerOnboardingScope} from './soldkicks-open-seller-onboarding.mjs';
import {auctionSellerSetupPath} from './studio-signin';

export const openSellerSetupPath=auctionSellerSetupPath;

// Keep buyer-facing entry absent until all app and DB admission gates agree.
export async function canShowOpenSellerSetup(user:User,liveOnly=false){
  const scope=openSellerOnboardingScope();
  if(!scope||(liveOnly&&!scope.livemode)||!user.email_confirmed_at||user.is_anonymous||
     !openSellerOnboardingActor(scope,user.id))return false;
  try{
    await requireMarketplaceAccess(user.id,true);
    const prefix=scope.livemode?'soldkicks_auction_':'soldkicks_auction_preview_';
    const {data,error}=await admin().rpc(prefix+'read_multi_seller_enrollment',{p_actor:user.id});
    return !error&&data?.sellerId===user.id&&(['not_enrolled','reserved','bound','reservation_review'].includes(data.state)||
      !scope.livemode&&data.state==='existing_test_binding');
  }catch{return false;}
}
