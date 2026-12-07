import type {User} from '@supabase/supabase-js';
import {admin,requireMarketplaceAccess} from '@/lib/server';
import {liveSellerPilotEntryAllowed,sellerPilotOwnsOfficialInventory} from '@/lib/soldkicks-live-seller-onboarding-pilot.mjs';

// UI discovery only. The private page and POST authorize the seller separately.
export async function canShowPrivateSellerSetup(actor:User):Promise<boolean>{
  if(!liveSellerPilotEntryAllowed(process.env,actor))return false;
  try{
    await requireMarketplaceAccess(actor.id,true);
    const service=admin();
    const {data:profile,error}=await service.from('marketplace_profiles')
      .select('id,stripe_account_id').eq('id',actor.id).maybeSingle();
    if(error||profile?.id!==actor.id||profile.stripe_account_id||
      await sellerPilotOwnsOfficialInventory(service,actor.id))return false;
    // An empty row is normal. A missing/unavailable ledger is not a usable setup.
    const ledger=await service.from('soldkicks_live_direct_seller_pilot')
      .select('profile_id',{head:true}).eq('profile_id',actor.id);
    return !ledger.error;
  }catch{return false;}
}
