import type {Metadata} from 'next';
import Link from 'next/link';
import {headers} from 'next/headers';
import {notFound} from 'next/navigation';
import {z} from 'zod';
import {admin,viewer} from '@/lib/server';
import {isOfficialVariantQaBuyer,mayViewOfficialVariantQa,officialVariantQaConnection} from '@/lib/official-variant-qa-environment';
import {isolatedOfficialGroupedQa,officialGroupedQaPath} from '@/lib/official-grouped-qa-environment';
import {VariantConnectionCheck,VariantSandboxCheckout,type QaSizeOption} from './variant-sandbox-checkout';

export const metadata:Metadata={title:'Official Drops: Sandbox checkout QA',robots:{index:false,follow:false}};
type FixtureRow={id:string;model_name:string;us_size:number;size_system:string;price_cents:number;
  official_inventory:{available_units:number;enabled:boolean;supplier_id:string|null}|null};

export default async function OfficialVariantSandboxPage({searchParams}:{
  searchParams:Promise<{order?:string}>;
}){
  const requestHeaders=await headers();
  const origin='https://'+requestHeaders.get('host');
  const connection=officialVariantQaConnection(process.env,origin);
  if(connection.state==='outside')notFound();
  const user=await viewer();
  if(!user||!mayViewOfficialVariantQa(process.env,user.email,Boolean(user.email_confirmed_at)))notFound();
  const {order}=await searchParams;
  const buyer=isOfficialVariantQaBuyer(user.email);
  const fixture=buyer&&connection.state==='configured'
    ?await admin().from('sneaker_listings').select('id,model_name,us_size,size_system,price_cents,official_inventory!inner(available_units,enabled,supplier_id)')
      .like('model_name','Sandbox QA %').not('listing_group_id','is',null).eq('is_official',true).eq('is_dropship',false)
      .eq('listing_type','buy_now').eq('status','active').neq('seller_id',user.id)
      .eq('official_inventory.enabled',true).is('official_inventory.supplier_id',null)
      .gt('official_inventory.available_units',0).order('us_size').limit(30).overrideTypes<FixtureRow[],{merge:false}>()
    :null;
  const options:QaSizeOption[]=(fixture?.data??[]).flatMap(row=>row.official_inventory?[{
    id:row.id,name:row.model_name,size:row.us_size,sizeSystem:row.size_system,
    priceCents:row.price_cents,quantity:row.official_inventory.available_units,
  }]:[]);
  return <main className="mx-auto max-w-lg space-y-5 px-4 py-8">
    <Link href="/profile" className="button min-h-11">← Back to Buyer Dashboard</Link>
    <h1 className="text-2xl font-bold">Official Drops: Sandbox Checkout</h1>
    <p>Quality assurance only. Enter only fixture details and Stripe Sandbox test cards, never real payment or personal information.</p>
    {buyer&&isolatedOfficialGroupedQa(process.env,origin)&&<Link href={officialGroupedQaPath} className="button min-h-11">Open grouped stock test</Link>}
    <VariantConnectionCheck problems={connection.state==='blocked'?connection.problems:[]}/>
    {!buyer&&<p>Sign in as a confirmed synthetic Sandbox buyer to open the test checkout controls.</p>}
    {fixture?.error&&<p role="alert">Test sizes could not load. You can still verify an existing test order below.</p>}
    {buyer&&connection.state==='configured'&&<VariantSandboxCheckout initialOrder={z.uuid().safeParse(order).success?(order??''):''} options={options}/>}
  </main>;
}
