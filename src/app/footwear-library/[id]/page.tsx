import FootwearCommunityFeedback from '@/components/FootwearCommunityFeedback';
import {footwearCommunityEnabled} from '@/lib/footwear-community-environment';
import type {Metadata} from 'next';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import InnerBrandSurface from '@/components/InnerBrandSurface';
import {footwearLibraryQuery,footwearLibraryReferenceUrl,parseFootwearLibraryFilters,type LibraryParams} from '@/lib/footwear-library-filters';
import {footwearLibraryEnabled,footwearLibraryIndexable,footwearLibraryPath} from '@/lib/footwear-library-rollout';
import {readFootwearLibraryProduct,type LibraryOffer} from '@/lib/footwear-library';
import {inventoryCount,ProductPhoto,productDescription,retailPrice} from '../shared';

export const dynamic='force-dynamic';
type Props={params:Promise<{id:string}>;searchParams:Promise<LibraryParams>};
const titleFor=(product:{brand:string;model:string;colorway:string|null})=>
  [product.brand+' '+product.model,product.colorway].filter(Boolean).join(' | ');
const productCanonical=(id:string)=>'https://soldkicks.com'+footwearLibraryPath+'/'+encodeURIComponent(id);

export async function generateMetadata({params}:Props):Promise<Metadata>{
  if(!footwearLibraryEnabled())return {title:'Footwear not found',robots:{index:false,follow:false}};
  const {id}=await params;
  const product=await readFootwearLibraryProduct(id);
  if(!product)return {title:'Footwear not found',robots:{index:false,follow:false}};
  const title=titleFor(product);
  const description=productDescription(product.description)||'Explore verified '+title+' product information and current SoldKicks inventory.';
  const image=footwearLibraryReferenceUrl(product.reference_photo_path,process.env.NEXT_PUBLIC_SUPABASE_URL);
  return {
    title,description,alternates:{canonical:productCanonical(product.id)},
    ...(image?{openGraph:{title,description,images:[{url:image}]} }:{}),
    ...(!footwearLibraryIndexable()?{robots:{index:false,follow:false}}:{}),
  };
}

export default async function FootwearLibraryProductPage({params,searchParams}:Props){
  if(!footwearLibraryEnabled())notFound();
  const {id}=await params;
  const product=await readFootwearLibraryProduct(id);
  if(!product)notFound();
  const input=await searchParams;
  const f=parseFootwearLibraryFilters(input);
  const home=input.from==='home';
  const homeQuery=new URLSearchParams({library:'1'});
  if(f.query)homeQuery.set('q',f.query);
  if(f.brand)homeQuery.set('brand',f.brand);
  if(f.stock)homeQuery.set('stock','1');
  homeQuery.set('result',product.id);
  const back=home?'/?'+homeQuery.toString()+'#footwear-library':
    footwearLibraryPath+footwearLibraryQuery(f)+'#style-'+encodeURIComponent(product.id);
  const title=titleFor(product);
  const photos=[...new Set([product.reference_photo_path,...product.reference_photo_paths])].filter((p):p is string=>
    Boolean(footwearLibraryReferenceUrl(p,process.env.NEXT_PUBLIC_SUPABASE_URL)));
  const description=productDescription(product.description);
  const publishedOffers=footwearLibraryIndexable()?product.offers.filter(offer=>
    Number.isSafeInteger(offer.asking_price_cents)&&offer.asking_price_cents!>0&&offer.available_quantity>0).slice(0,20):[];
  const structuredData={
    '@context':'https://schema.org','@type':'Product',name:title,
    url:productCanonical(product.id),brand:{'@type':'Brand',name:product.brand},
    ...(product.colorway?{color:product.colorway}:{}),...(product.style_code?{sku:product.style_code}:{}),
    ...(publishedOffers.length?{offers:publishedOffers.map(offer=>({
      '@type':'Offer',priceCurrency:'USD',price:(offer.asking_price_cents!/100).toFixed(2),
      availability:'https://schema.org/InStock',url:'https://soldkicks.com/marketplace?listing='+encodeURIComponent(offer.listing_id),
    }))}:{}),
    ...(description?{description}:{}),...(photos.length?{image:photos.map(path=>footwearLibraryReferenceUrl(path,process.env.NEXT_PUBLIC_SUPABASE_URL))}:{}),
  };
  return <InnerBrandSurface className="mx-auto max-w-5xl space-y-5 px-3 py-5 sm:px-7 sm:py-8">
    <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify(structuredData).replace(/</g,'\\u003c')}}/>
    <nav aria-label="Footwear Library navigation"><Link href={back} className="inline-block min-h-11 py-2 underline">← Back to {home?'Homepage Library':'Footwear Library'}</Link></nav>
    <header className="space-y-2">
      <p className="text-sm font-bold text-[#F58426]">SoldKicks Footwear Library™</p>
      <h1 className="break-words">{product.brand} {product.model}</h1>
      {product.colorway&&<p>Colorway: {product.colorway}</p>}
      {product.style_code&&<p>Style code / SKU: {product.style_code}</p>}
      {product.barcodes.length>0&&<p>Verified barcode{product.barcodes.length===1?'':'s'}: {product.barcodes.join(', ')}</p>}
      {product.category&&product.category!=='unknown'&&<p className="capitalize">Category: {product.category.replaceAll('_',' ')}</p>}
      <p>Original U.S. retail: <strong>{retailPrice(product.retail_price_cents)}</strong></p>
      <p className="font-semibold text-[#F58426]">{inventoryCount(product.available_quantity)}</p>
      {description&&<p className="break-words">{description}</p>}
    </header>
    <section aria-label="Approved product photographs" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {photos.length?photos.map((path,index)=><ProductPhoto key={path} path={path} alt={title+' approved reference '+(index+1)}/>):
        <ProductPhoto path={null} alt={title}/>}
    </section>
    {footwearCommunityEnabled()&&<FootwearCommunityFeedback kind="catalog" id={product.id}/>}
    <section className="panel space-y-3" aria-labelledby="library-sellers">
      <h2 id="library-sellers">Available from sellers</h2>
      {product.offers.length?<ul className="grid gap-3">
        {product.offers.map((offer,index)=><ProductOffer key={[offer.listing_id,offer.size_system,offer.size,index].join(':')} offer={offer}/>)}
      </ul>:<p>Out of stock. This verified product remains in the Footwear Library.</p>}
    </section>
  </InnerBrandSurface>;
}

function ProductOffer({offer}:{offer:LibraryOffer}){
  return <li className="flex min-w-0 flex-wrap items-start justify-between gap-3 rounded-xl border border-[#006BB6]/50 p-3">
    <div className="min-w-0 space-y-1">
      <p className="break-words font-semibold">{offer.is_official?'SoldKicks Official Drops':offer.seller_name||'Marketplace seller'}</p>
      <p>Size: {[offer.size_system,offer.size].filter(Boolean).join(' ')||'See listing'}</p>
      {offer.condition&&<p className="break-words">Condition: {offer.condition}</p>}
      <p>Seller asking price: {retailPrice(offer.asking_price_cents)}</p>
      <p>{inventoryCount(offer.available_quantity)}</p>
    </div>
    <Link className="button min-h-11" href={'/marketplace?listing='+encodeURIComponent(offer.listing_id)}>View marketplace listing</Link>
  </li>;
}
