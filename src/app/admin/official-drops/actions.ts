'use server';

import {redirect} from 'next/navigation';
import {z} from 'zod';
import {requireAdministrator} from '@/lib/administrator';
import {notifyOrder} from '@/lib/email';
import {listingDetails} from '@/lib/listing-input';
import {dropshipInput} from '@/lib/dropship-input';
import {listingPhotoCount} from '@/lib/listing-photos';
import {readAdditionalListingVariants,validateListingVariants} from '@/lib/listing-variant-input';
import {isListingFootwearCategory,postedFootwearRange} from '@/lib/listing-footwear-category';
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
    const selectedCategory=field(form,'footwear_category');
    if((!id||designation)&&!isListingFootwearCategory(selectedCategory))throw new Error('Choose a sneaker category.');
    if(selectedCategory==='kids'?Boolean(sizing):(!id||designation)&&!sizing)throw new Error('Choose the sizing printed on the shoe label.');
    const item=officialListing.parse({
      brand:field(form,'brand'),model_name:field(form,'model_name'),style_code_sku:field(form,'style_code_sku'),
      size_system:field(form,'size_system'),us_size:Number(field(form,'us_size')),main_color:field(form,'main_color')||null,
      ...(sizing?{footwear_sizing:sizing}:selectedCategory==='kids'?{footwear_sizing:null}:{}),
      ...(selectedCategory?{footwear_category:selectedCategory}:{}),
      condition:field(form,'condition'),box_status:field(form,'box_status'),description:field(form,'description'),
      price_cents:money(form,'price'),
    });
    const range=postedFootwearRange(item.size_system,item.footwear_category==='kids'?'youth':item.footwear_sizing);
    if(item.us_size<range.min || item.us_size>range.max || form.get('authentic')!=='on') throw new Error('Invalid listing');
    const client=admin();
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
    const additional=readAdditionalListingVariants(form,{system:item.size_system,footwear:item.footwear_sizing});
    const p_item={...item,photo_urls:photos};
    const p_wholesale=metadata?0:money(form,'wholesale');
    const variantsEnabled=process.env.LISTING_VARIANTS_ENABLED==='true';
    const groupedSingleSize=variantsEnabled&&!id&&!useDropship&&!options.p_supplier&&options.p_units>1;
    if(additional.length||groupedSingleSize){
      if(!variantsEnabled)throw new Error('variants-unavailable');
      if(id||useDropship||options.p_supplier)throw new Error('Additional sizes require a new in-hand listing with SoldKicks fulfillment.');
      const p_variants=validateListingVariants([
        {us_size:item.us_size,size_system:item.size_system,footwear_sizing:item.footwear_sizing,price_cents:item.price_cents,available_units:options.p_units},
        ...additional,
      ],{mustHaveStock:options.p_enabled,category:item.footwear_category,brand:item.brand});
      const {error}=await client.rpc('save_official_inventory_variants',{
        p_admin:user.id,p_item,p_variants,p_wholesale,p_reference:options.p_reference,
        p_shipping:options.p_shipping,p_fulfillment:options.p_fulfillment,p_enabled:options.p_enabled,
      });
      if(error?.code==='PGRST202'||error?.code==='42883')throw new Error('variants-unavailable');
      if(error) throw error;
    }else{
      const {error}=metadata
        ?await client.rpc('soldkicks_create_official_dropship',{p_admin:user.id,p_item,
          p_supplier:metadata,p_details:{approved_supplier:options.p_supplier,reference:options.p_reference,shipping:options.p_shipping,
            fulfillment:options.p_fulfillment,units:options.p_units,enabled:options.p_enabled}})
        :await client.rpc('save_official_inventory',{p_admin:user.id,p_listing:id,p_item,...options,p_wholesale});
      if(error) throw error;
    }
  }catch(error){
    if(error instanceof Error&&error.message==='variants-unavailable')redirect(base+'?result=variants-unavailable');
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
