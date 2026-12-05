'use server';

import {redirect} from 'next/navigation';
import {z} from 'zod';
import {requireAdministrator} from '@/lib/administrator';
import {notifyOrder} from '@/lib/email';
import {listingDetails} from '@/lib/listing-input';
import {dropshipInput} from '@/lib/dropship-input';
import {listingPhotoCount} from '@/lib/listing-photos';
import {listingVariantSandbox,listingVariantsPreview} from '@/lib/listing-variant-rollout';
import {readAdditionalListingVariants,validateListingVariants} from '@/lib/listing-variant-input';
import {sizeRanges} from '@/lib/market';
import {shippingCarriers} from '@/lib/orders';
import {admin} from '@/lib/server';

const base='/admin/official-drops';
const uuid=z.uuid();
const cents=z.number().int().min(0).max(1000000);
const officialListing=listingDetails.omit({listing_type:true}).extend({
  model_name:z.string().trim().min(1).max(100),
  style_code_sku:z.string().trim().regex(/^(?:[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63})?$/),
  us_size:z.number().multipleOf(.5),
  condition:listingDetails.shape.condition.refine(value=>value!=='Not specified'),
});

function field(form:FormData,name:string) {
  return String(form.get(name)??'');
}
function money(form:FormData,name:string) {
  const amount=z.string().regex(/^\d{1,5}(?:\.\d{1,2})?$/).parse(field(form,name));
  return cents.parse(Math.round(Number(amount)*100));
}

export async function saveInventory(listingId:string|null,form:FormData) {
  const user=await requireAdministrator();
  const designation=form.get('designation')==='on';
  try{
    const id=listingId===null?null:uuid.parse(listingId);
    const sizing=field(form,'footwear_sizing');
    const client=admin();
    if(id&&designation&&listingVariantsPreview()){
      const existing=await client.from('sneaker_listings').select('listing_group_id').eq('id',id).maybeSingle();
      if(existing.error||existing.data?.listing_group_id)throw new Error('A seller size group cannot be designated as Official stock.');
    }
    if(!id&&!sizing) throw new Error('Choose men’s or women’s sizing.');
    const item=officialListing.parse({
      brand:field(form,'brand'),model_name:field(form,'model_name'),style_code_sku:field(form,'style_code_sku'),
      size_system:field(form,'size_system'),us_size:Number(field(form,'us_size')),main_color:field(form,'main_color')||null,
      ...(sizing?{footwear_sizing:sizing}:{}),
      condition:field(form,'condition'),box_status:field(form,'box_status'),description:field(form,'description'),
      price_cents:money(form,'price'),
    });
    const range=sizeRanges[item.size_system];
    if(item.us_size<range.min || item.us_size>range.max || form.get('authentic')!=='on') throw new Error('Invalid listing');
    const bucket=client.storage.from('sneaker-photos');
    const paths=z.array(z.string().regex(/^[\w-]+\/[\w-]+\.(jpg|png|webp)$/)).max(listingPhotoCount.max)
      .parse(JSON.parse(field(form,'photo_paths')||'[]'));
    let photos:string[];
    if(paths.length){
      if(new Set(paths).size!==paths.length || paths.some(path=>!path.startsWith(user.id+'/'))) throw new Error('Invalid photos');
      const files=await Promise.all(paths.map(path=>bucket.exists(path)));
      if(files.some(file=>file.error||!file.data)) throw new Error('Missing photo');
      photos=paths.map(path=>bucket.getPublicUrl(path).data.publicUrl);
    }else{
      if(!id) throw new Error('Photos are required');
      const result=await client.from('sneaker_listings').select('photo_urls').eq('id',id).single();
      if(result.error) throw result.error;
      photos=result.data.photo_urls;
    }
    const useDropship=form.get('dropship')==='on';
    if(useDropship&&id)throw new Error('Supplier shipment can only be selected on a new listing.');
    const metadata=useDropship?dropshipInput.parse({
      supplier_name:field(form,'supplier_name'),supplier_url:field(form,'supplier_url'),supplier_sku:field(form,'supplier_sku'),
      supplier_cost_cents:money(form,'supplier_cost'),shipping_min_days:Number(field(form,'shipping_min_days')),
      shipping_max_days:Number(field(form,'shipping_max_days')),
    }):null;
    const options={
      p_supplier:uuid.nullable().parse(field(form,'supplier')||null),
      p_reference:z.string().trim().min(1).max(1000).parse(field(form,'reference')),
      p_shipping:money(form,'shipping'),p_fulfillment:money(form,'fulfillment'),
      p_units:z.coerce.number().int().min(id?-10000:0).max(10000).parse(field(form,'units')),
      p_enabled:form.get('enabled')==='on',
    };
    const variantsEnabled=listingVariantsPreview();
    const additional=readAdditionalListingVariants(form,{system:item.size_system,footwear:item.footwear_sizing});
    const grouped=additional.length>0||variantsEnabled&&!id&&!useDropship&&!options.p_supplier&&options.p_units>1;
    if(grouped){
      if(!variantsEnabled||id||useDropship||options.p_supplier||!item.footwear_sizing)
        throw new Error('New in-hand SoldKicks inventory only');
      const category=item.footwear_sizing==='womens'?'women':'men';
      const variants=validateListingVariants([{
        us_size:item.us_size,size_system:item.size_system,footwear_sizing:item.footwear_sizing,
        available_units:options.p_units,price_cents:item.price_cents,
      },...additional],{mustHaveStock:options.p_enabled,category,brand:item.brand});
      const result=await client.rpc('save_official_inventory_variants',{
        p_admin:user.id,p_item:{...item,footwear_category:category,photo_urls:photos},p_variants:variants,
        p_reference:options.p_reference,p_wholesale:money(form,'wholesale'),p_shipping:options.p_shipping,
        p_fulfillment:options.p_fulfillment,p_enabled:options.p_enabled,
      });
      if(result.error||typeof result.data!=='string')throw new Error('Size inventory was not saved');
    }else{
    const {error}=metadata
      ?await client.rpc('soldkicks_create_official_dropship',{p_admin:user.id,p_item:{...item,photo_urls:photos},
        p_supplier:metadata,p_details:{approved_supplier:options.p_supplier,reference:options.p_reference,shipping:options.p_shipping,
          fulfillment:options.p_fulfillment,units:options.p_units,enabled:options.p_enabled}})
      :await client.rpc('save_official_inventory',{p_admin:user.id,p_listing:id,p_item:{...item,photo_urls:photos},
        ...options,p_wholesale:money(form,'wholesale')});
    if(error) throw error;
    }
  }catch(error){
    console.error('Official listing could not be saved',error instanceof Error?error.name:'database');
    redirect(base+'?result=inventory-error');
  }
  redirect(base+'?result=saved'+(designation?'&view=inventory':''));
}

export async function saveSupplier(supplierId:string|null,form:FormData) {
  await requireAdministrator();
  try{
    const {error}=await admin().rpc('set_official_supplier',{
      p_supplier:uuid.nullable().parse(supplierId),
      p_name:z.string().trim().min(1).max(160).parse(field(form,'name')),
      p_contact:z.string().trim().max(1000).parse(field(form,'contact')),
      p_approved:form.get('approved')==='on',p_active:form.get('active')==='on',
    });
    if(error) throw error;
  }catch{
    redirect(base+'?result=supplier-error&view=suppliers');
  }
  redirect(base+'?result=saved&view=suppliers');
}

export async function fulfillOrder(orderId:string,mode:'live'|'test',form:FormData) {
  await requireAdministrator();
  const target=base+'?view=orders&mode='+mode;
  try{
    const id=uuid.parse(orderId);
    if(listingVariantSandbox()){
      const scope=await admin().from('orders').select('official_variant_sandbox').eq('id',id).maybeSingle();
      if(scope.error||scope.data?.official_variant_sandbox)throw new Error('Sandbox QA orders cannot be fulfilled.');
    }
    const ship=form.get('intent')==='ship';
    if(ship){
      const order=await admin().from('orders').select('is_dropship').eq('id',id).maybeSingle();
      if(order.error||order.data?.is_dropship)throw new Error('Use supplier fulfillment for this order.');
    }
    const {error}=await admin().rpc('fulfill_official_order',{
      p_order:id,p_supplier:uuid.nullable().parse(field(form,'supplier')||null),
      p_carrier:ship?z.enum(shippingCarriers).parse(field(form,'carrier')):null,
      p_tracking:ship?z.string().trim().min(6).max(40).parse(field(form,'tracking')).toUpperCase():null,
    });
    if(error) throw error;
    if(ship) await notifyOrder(id,'shipping');
  }catch{
    redirect(target+'&result=fulfillment-error');
  }
  redirect(target+'&result=saved');
}
