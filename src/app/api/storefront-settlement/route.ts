import {z} from 'zod';
import {account,admin,endpoint,RequestError,requireMarketplaceAccess} from '@/lib/server';
import {startStorefrontPreviewSetup} from '@/lib/storefront-preview-setup';
import {storefrontSettlementEnabled} from '@/lib/storefront-preview-policy';
import {listStorefrontSettlementInbox,offerStorefrontSecondChance,storefrontSettlementStatus,storefrontWinnerRecovery} from '@/lib/storefront-settlement';

const listingId=z.uuid();
const actions=z.discriminatedUnion('action',[
  z.object({action:z.literal('inbox')}).strict(),
  z.object({action:z.literal('status'),listingId}).strict(),
  z.object({action:z.literal('start_setup'),listingId,amountCents:z.number().int().min(500).max(1000000),consent:z.literal(true)}).strict(),
  z.object({action:z.literal('recover'),listingId}).strict(),
  z.object({action:z.literal('offer_second'),listingId}).strict(),
]);

export const POST=endpoint(async request=>{
  const input=actions.parse(await request.json());
  const profile=await account();
  const enabled=storefrontSettlementEnabled(process.env);
  if(input.action==='inbox')return {enabled,items:enabled?await listStorefrontSettlementInbox(profile.id):[]};
  if(!enabled){
    if(input.action==='status'){
      const owned=await admin().from('sneaker_listings').select('id').eq('id',input.listingId)
        .eq('seller_id',profile.id).not('storefront_duration_seconds','is',null)
        .lte('ends_at',new Date().toISOString()).maybeSingle();
      if(owned.error)throw owned.error;
      return {state:'unavailable',isSeller:Boolean(owned.data),canRecover:false,canOfferSecondChance:false,canRelist:Boolean(owned.data)};
    }
    throw new RequestError('Storefront test settlement is unavailable.',409);
  }
  if(input.action==='start_setup'||input.action==='recover'||input.action==='offer_second')await requireMarketplaceAccess(profile.id,input.action!=='recover');
  if(input.action==='start_setup')return startStorefrontPreviewSetup(profile,input.listingId,input.amountCents);
  if(input.action==='recover')return storefrontWinnerRecovery(profile.id,input.listingId);
  if(input.action==='offer_second'){
    await offerStorefrontSecondChance(profile.id,input.listingId);
  }
  return storefrontSettlementStatus(profile.id,input.listingId);
});
