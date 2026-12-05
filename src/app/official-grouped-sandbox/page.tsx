import type {Metadata} from 'next';
import Link from 'next/link';
import {headers} from 'next/headers';
import {notFound} from 'next/navigation';
import {z} from 'zod';
import {admin,viewer} from '@/lib/server';
import {isOfficialVariantQaBuyer} from '@/lib/official-variant-qa-environment';
import {isolatedOfficialGroupedQa} from '@/lib/official-grouped-qa-environment';
import {VariantSandboxCheckout,type QaSizeOption} from '../official-variant-sandbox/variant-sandbox-checkout';

export const metadata:Metadata={title:'Official Drops: Grouped Sandbox checkout QA',robots:{index:false,follow:false}};
export const dynamic='force-dynamic';
type FixtureRow={id:string;model_name:string;us_size:number;size_system:string;price_cents:number;
  official_inventory:{available_units:number;enabled:boolean;supplier_id:string|null}|null};

export default async function OfficialGroupedSandboxPage({searchParams}:{searchParams:Promise<{order?:string}>}){
  const host=(await headers()).get('host');
  if(!isolatedOfficialGroupedQa(process.env,'https://'+host))notFound();
  const user=await viewer();
  if(!user?.email_confirmed_at||!isOfficialVariantQaBuyer(user.email))notFound();
  const {order}=await searchParams;
  const fixture=await admin().from('sneaker_listings').select('id,model_name,us_size,size_system,price_cents,official_inventory!inner(available_units,enabled,supplier_id)')
    .like('model_name','Sandbox Grouped QA %').not('listing_group_id','is',null).eq('is_official',true).eq('is_dropship',false)
    .eq('listing_type','buy_now').eq('status','active').is('moderated_at',null).neq('seller_id',user.id)
    .eq('official_inventory.enabled',true).is('official_inventory.supplier_id',null)
    .gt('official_inventory.available_units',0).order('us_size').limit(30).overrideTypes<FixtureRow[],{merge:false}>();
  const options:QaSizeOption[]=(fixture.data??[]).flatMap(row=>row.official_inventory?[{
    id:row.id,name:row.model_name,size:row.us_size,sizeSystem:row.size_system,
    priceCents:row.price_cents,quantity:row.official_inventory.available_units,
  }]:[]);
  return <main className="mx-auto max-w-lg space-y-5 px-4 py-8">
    <Link href="/official-variant-sandbox" className="button min-h-11">← Back to Sandbox Checkout QA</Link>
    <h1 className="text-2xl font-bold">Official Drops: Grouped Sandbox Checkout</h1>
    <p>Quality assurance only. Use Stripe’s test card and fictional shipping details. No production checkout or shipping is started.</p>
    {fixture.error&&<p role="alert">Test sizes could not load. You can still verify an existing grouped test order below.</p>}
    <VariantSandboxCheckout flow="grouped" initialOrder={z.uuid().safeParse(order).success?(order??''):''} options={options}/>
  </main>;
}
