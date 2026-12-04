import Link from 'next/link';
import {type ReactNode} from 'react';
import {type SupabaseClient} from '@supabase/supabase-js';
import StorefrontBrand,{StorefrontHomeGrid} from '@/app/sellers/[id]/StorefrontBrand';
import StorefrontLive from '@/app/sellers/[id]/StorefrontLive';
import {loadSellerLiveRoom} from '@/lib/live-feed';
import {storefrontLivePosition,type StorefrontSettings} from '@/lib/storefront';

const defaults:StorefrontSettings={
  store_name:'SoldKicks Official',
  store_tagline:'Sneakers from the SoldKicks team.',
  store_accent:'blue',
  store_banner_path:null,
  bio:null,
};

function officialSellers(client:SupabaseClient){
  return client.from('sneaker_listings').select('seller_id')
    .eq('is_official',true).eq('status','active').eq('listing_type','buy_now').is('moderated_at',null);
}

async function officialSeller(client:SupabaseClient){
  // Only attach an individual account's public profile and livestream if the entire
  // public Official shop has one unambiguous owner, independent of pagination.
  const first=await officialSellers(client).order('id').limit(1).maybeSingle<{seller_id:string}>();
  const id=first.data?.seller_id;
  if(first.error||!id)return null;
  const other=await officialSellers(client).neq('seller_id',id).limit(1).maybeSingle();
  if(other.error||other.data)return null;
  const profile=await client.from('marketplace_profiles')
    .select('store_tagline,store_accent,store_banner_path,store_live_position')
    .eq('id',id).maybeSingle<Pick<StorefrontSettings,'store_tagline'|'store_accent'|'store_banner_path'>&{store_live_position:unknown}>();
  return {id,profile:profile.data};
}

export default async function OfficialShopHome({client,administratorId,children}:{
  client:SupabaseClient|null;administratorId:string|null;children:ReactNode;
}){
  const owner=client?await officialSeller(client):null;
  const shop:StorefrontSettings={
    ...defaults,
    store_tagline:owner?.profile?.store_tagline||defaults.store_tagline,
    store_accent:owner?.profile?.store_accent??defaults.store_accent,
    store_banner_path:owner?.profile?.store_banner_path??null,
  };
  const banner=client&&shop.store_banner_path?client.storage.from('sneaker-photos').getPublicUrl(shop.store_banner_path).data.publicUrl:null;
  const position=storefrontLivePosition(owner?.profile?.store_live_position);
  const room=client&&owner?await loadSellerLiveRoom(client,owner.id).catch(()=>null):null;
  return <>
    <StorefrontBrand shop={shop} username="SoldKicks" banner={banner} hideHandle>
      {administratorId&&owner?.id===administratorId&&<Link className="button min-h-11" href={'/sellers/'+owner.id+'?view=settings&from=official'}>Edit shop</Link>}
      {administratorId&&<Link className="button min-h-11" href="/admin/official-drops">Manage Official Drops</Link>}
    </StorefrontBrand>
    <StorefrontHomeGrid position={position} live={owner&&<StorefrontLive sellerId={owner.id} initial={room} banner={position==='top-banner'}/>}>
      {children}
    </StorefrontHomeGrid>
  </>;
}
