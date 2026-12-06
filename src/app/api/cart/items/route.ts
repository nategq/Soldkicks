import { NextResponse } from 'next/server';
import { checkoutRoute } from '@/lib/official-checkout-policy';
import { conditionLabels,listingSize,type Listing } from '@/lib/market';
import { readListingShipping,shippingText } from '@/lib/seller-listing-presets';
import { readListingDescription,separateOfficialDelivery } from '@/lib/structured-listing-description';
import { bagLimit,isBagId,maxBagQuantity,type BagProduct } from '@/lib/shopping-bag';
import { admin,configured,db } from '@/lib/server';

type CartListing=Pick<Listing,'id'|'seller_id'|'is_official'|'is_dropship'|'brand'|'model_name'|'photo_urls'|
  'us_size'|'size_system'|'footwear_sizing'|'footwear_category'|'product_category'|'apparel_size'|'listing_group_id'|
  'variant_quantity'|'condition'|'description'|'shipping_min_days'|'shipping_max_days'|'price_cents'|'listing_type'> &
  {seller:{username?:string}|{username?:string}[]|null};
const headers={'Cache-Control':'private, no-store'};
export async function GET(request:Request){
  const requested=new URL(request.url).searchParams.getAll('id');
  if(requested.length>bagLimit||requested.some(id=>!isBagId(id)))return NextResponse.json({error:'Invalid bag items.'},{status:400,headers});
  if(!requested.length)return NextResponse.json({items:[]},{headers});
  if(!configured())return NextResponse.json({error:'Availability could not load.'},{status:503,headers});
  const client=await db();
  const {data,error}=await client.from('sneaker_listings')
    .select('id,seller_id,is_official,is_dropship,brand,model_name,photo_urls,us_size,size_system,footwear_sizing,footwear_category,product_category,apparel_size,listing_group_id,variant_quantity,condition,description,shipping_min_days,shipping_max_days,price_cents,listing_type,seller:marketplace_profiles!sneaker_listings_seller_id_fkey(username)')
    .in('id',[...new Set(requested)]).eq('listing_type','buy_now').eq('status','active').is('moderated_at',null);
  if(error)return NextResponse.json({error:'Availability could not load.'},{status:503,headers});
  const publicListings=(data??[]) as unknown as CartListing[];
  const officialIds=publicListings.filter(item=>item.is_official).map(item=>item.id);
  const stock=new Map<string,number>();
  if(officialIds.length){
    // Only read units for Official listing IDs already visible through normal public RLS.
    // Do not expose supplier details or query any other inventory row.
    const inventory=await admin().from('official_inventory').select('listing_id,available_units')
      .in('listing_id',officialIds).eq('enabled',true).is('supplier_id',null);
    if(inventory.error)return NextResponse.json({error:'Availability could not load.'},{status:503,headers});
    for(const item of inventory.data??[])stock.set(item.listing_id,item.available_units);
  }
  const items:BagProduct[]=publicListings.map(item=>{
    const structured=readListingShipping(item.description);
    const details=readListingDescription(structured.description);
    const official=Boolean(item.is_official);
    const {delivery}=separateOfficialDelivery(details.about,official);
    const preset=structured.shipping&&!official&&!item.is_dropship?shippingText(structured.shipping):null;
    const shipRange=item.shipping_min_days!=null&&item.shipping_max_days!=null&&item.is_dropship?
      'Estimated to ship from supplier in '+item.shipping_min_days+'–'+item.shipping_max_days+' days.':null;
    const rawSeller=item.seller;
    const seller=Array.isArray(rawSeller)?rawSeller[0]:rawSeller;
    const routing=checkoutRoute(process.env,{is_official:official,listing_type:item.listing_type});
    return {
      id:item.id,sellerId:item.seller_id,sellerName:official?'SoldKicks Official':seller?.username?'@'+seller.username:'Independent seller',
      official,title:item.brand+' '+item.model_name,photo:item.photo_urls?.[0]??null,
      size:listingSize(item)+(item.footwear_category==='kids'?' · GS / Kids':''),
      condition:details.flaws.startsWith('Factory defect / B-grade.')?'New · factory defect / B-grade':conditionLabels[item.condition]??'Condition not specified',
      unitPriceCents:item.price_cents,
      available:Math.max(0,Math.min(maxBagQuantity,official?stock.get(item.id)??0:item.listing_group_id?(typeof item.variant_quantity==='number'&&Number.isInteger(item.variant_quantity)?item.variant_quantity:0):1)),
      shippingEstimate:delivery??shipRange??(preset?.delivery?'Estimated tracked U.S. delivery: '+preset.delivery+'.':preset?.dispatch?'Estimated dispatch: '+preset.dispatch+'.':'Check the listing for shipping details.'),
      shippingCostCents:official&&!item.listing_group_id&&(routing==='official-live'||routing==='configured')?0:null,
      singleCheckout:official&&!item.listing_group_id&&(routing==='official-live'||routing==='configured'),
    };
  });
  return NextResponse.json({items},{headers});
}
