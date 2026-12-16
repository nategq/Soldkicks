import {appShareImage} from '@/lib/app-sharing';
import type {Metadata} from 'next';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import InnerBrandSurface from '@/components/InnerBrandSurface';
import {footwearLibraryQuery,parseFootwearLibraryFilters,type LibraryParams} from '@/lib/footwear-library-filters';
import {footwearLibraryEnabled,footwearLibraryIndexable,footwearLibraryPath,footwearLibraryPreview,footwearLibrarySuggestionsEnabled} from '@/lib/footwear-library-rollout';
import {conditions} from '@/lib/market';
import {readFootwearLibraryBrands,searchFootwearLibrary,type LibraryBrand,type LibraryStyle} from '@/lib/footwear-library';
import {inventoryCount,ProductPhoto,productDescription,retailPrice} from './shared';
import ReturnToResult from './ReturnToResult';

const categories=[['sneakers','Sneakers'],['boots','Boots'],['dress_shoes','Dress shoes'],['casual','Casual footwear'],['designer','Designer footwear'],['other','Other']];
export const dynamic='force-dynamic';
export async function generateMetadata({searchParams}:{searchParams:Promise<LibraryParams>}):Promise<Metadata>{
 const title='Sneaker & Footwear Library: Models, Colorways and Style Codes';
 const description='Look up sneaker and footwear models by brand, colorway or style code. Browse catalog details and see matching listings when available.';
 const filters=footwearLibraryQuery(parseFootwearLibraryFilters(await searchParams));
 return {
  title,description,
  openGraph:{title,description,url:footwearLibraryPath,siteName:'SoldKicks',images:[appShareImage]},
  twitter:{card:'summary_large_image',title,description,images:[appShareImage]},
  alternates:{canonical:'https://soldkicks.com/footwear-library'},
  ...(!footwearLibraryIndexable()||filters?{robots:{index:false,follow:false}}:{}),
 };
}

export default async function FootwearLibraryPage({searchParams}:{searchParams:Promise<LibraryParams>}){
  if(!footwearLibraryEnabled())notFound();
  const f=parseFootwearLibraryFilters(await searchParams);
  const result=await Promise.allSettled([searchFootwearLibrary(f),readFootwearLibraryBrands()]);
  const search=result[0].status==='fulfilled'?result[0].value:null;
  const brands=result[1].status==='fulfilled'?result[1].value:null;
  const href=(next:typeof f,page=next.page)=>footwearLibraryPath+footwearLibraryQuery(next,page);
  const category=f.category&&!categories.some(([key])=>key===f.category)?[...categories,[f.category,f.category]]:categories;
  return <InnerBrandSurface className="mx-auto max-w-6xl space-y-5 px-3 py-5 sm:px-7 sm:py-8">
    <header className="space-y-2">
      <Link href="/" className="inline-block min-h-11 py-2 underline">← Back to Home</Link>
      <h1>SoldKicks Footwear Library™</h1>
      <p className="text-sm font-bold tracking-wide text-[#F58426]">Discover Any Pair. Find Your Pair.</p>
      <p>Search verified footwear, whether or not it’s for sale. Free, no account needed.</p>
      {footwearLibraryPreview()&&<p className="text-xs text-zinc-300">Sandbox Preview. Any available inventory shown here is for testing only.</p>}
    </header>
    <form action={footwearLibraryPath} method="get" className="panel space-y-3">
      <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_auto]">
        <div className="grid min-w-0 gap-1">
          <label htmlFor="library-q" className="text-sm font-semibold">Search Sneakers, Shoes, Boots &amp; More</label>
          <input id="library-q" className="min-h-11 min-w-0" type="search" name="q" defaultValue={f.query}
            placeholder="Brand, model, colorway, style code or barcode" maxLength={80}/>
        </div>
        <label className="grid min-w-0 gap-1 text-sm font-semibold">Brand
          <select name="brand" defaultValue={f.brand} className="min-h-11 min-w-0">
            <option value="">All brands</option>
            {f.brand&&!brands?.some(row=>row.brand===f.brand)&&<option>{f.brand}</option>}
            {brands?.map(row=><option key={row.brand}>{row.brand}</option>)}
          </select>
        </label>
        <button className="button min-h-11" type="submit">Search</button>
      </div>
      {f.stock&&<input type="hidden" name="stock" value="1"/>}
      <details open={Boolean(f.category||f.size||f.sizeSystem||f.condition||f.minRetail!==null||f.maxRetail!==null)||undefined}>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">More search filters</summary>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1">Footwear category
            <select name="category" defaultValue={f.category} className="min-h-11 min-w-0">
              <option value="">All footwear</option>
              {category.map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="grid gap-1">Available size
            <input name="size" defaultValue={f.size} maxLength={20} placeholder="e.g. 10.5" className="min-h-11 min-w-0"/>
          </label>
          <label className="grid gap-1">Size system
            <select name="system" defaultValue={f.sizeSystem} className="min-h-11 min-w-0">
              <option value="">Any</option>
              {['US','EU','UK','CM','CN'].map(value=><option key={value}>{value}</option>)}
            </select>
          </label>
          <label className="grid gap-1">Condition
            <select name="condition" defaultValue={f.condition} className="min-h-11 min-w-0">
              <option value="">Any condition</option>
              {f.condition&&!conditions.some(value=>value===f.condition)&&<option>{f.condition}</option>}
              {conditions.map(value=><option key={value}>{value}</option>)}
            </select>
          </label>
          <label className="grid gap-1">Minimum original U.S. retail
            <input name="min" inputMode="decimal" defaultValue={f.minRetail===null?'':f.minRetail/100} maxLength={11} placeholder="USD" className="min-h-11 min-w-0"/>
          </label>
          <label className="grid gap-1">Maximum original U.S. retail
            <input name="max" inputMode="decimal" defaultValue={f.maxRetail===null?'':f.maxRetail/100} maxLength={11} placeholder="USD" className="min-h-11 min-w-0"/>
          </label>
          <button type="submit" className="button min-h-11 self-end">Apply filters</button>
        </div>
      </details>
    </form>
    <nav aria-label="Footwear availability" className="flex flex-wrap gap-2">
      <Link prefetch={false} className="button min-h-11" aria-current={!f.stock?'page':undefined} href={href({...f,stock:false},1)}>Entire Footwear Library</Link>
      <Link prefetch={false} className="button min-h-11" aria-current={f.stock?'page':undefined} href={href({...f,stock:true},1)}>In Stock Only</Link>
      <Link className="inline-block min-h-11 p-2 underline" href={footwearLibraryPath}>Clear filters</Link>
    </nav>
    <BrandMenu brands={brands} brandHref={brand=>href({...f,brand},1)}/>
    {!search?<p className="panel" role="status">The Footwear Library is temporarily unavailable. Please try again shortly.</p>
      :search.styles.length===0?<section className="panel space-y-2">
        <h2>No verified footwear matches these filters</h2>
        <p>Try fewer filters or enter the style code from the shoe’s label.</p>
        {footwearLibrarySuggestionsEnabled()&&<Link href="/footwear-library/suggest" className="inline-block min-h-11 py-2 underline">Suggest footwear for verification</Link>}
      </section>:<>
        <ReturnToResult/>
        <section aria-label="Footwear search results" className="grid grid-cols-1 items-start gap-3 min-[390px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
          {search.styles.map(style=><StyleCard key={style.id} style={style} href={footwearLibraryPath+'/'+encodeURIComponent(style.id)+footwearLibraryQuery(f)}/>)}
        </section>
        <nav aria-label="Library pages" className="flex items-center gap-3">
          {f.page>1&&<Link className="button min-h-11" href={href(f,f.page-1)}>Previous</Link>}
          <span>Page {f.page}</span>
          {search.hasNext&&<Link className="button min-h-11" href={href(f,f.page+1)}>Next</Link>}
        </nav>
      </>}
  </InnerBrandSurface>;
}

function BrandMenu({brands,brandHref}:{brands:LibraryBrand[]|null;brandHref:(brand:string)=>string}){
  return <details className="panel">
    <summary className="min-h-11 cursor-pointer py-2 font-semibold">Browse brands and available inventory</summary>
    {brands?<ul className="grid max-h-64 grid-cols-1 content-start gap-1 overflow-auto sm:grid-cols-2 md:grid-cols-3">
      {brands.map(row=><li key={row.brand}><Link prefetch={false} href={brandHref(row.brand)} className="flex min-h-11 flex-wrap justify-between gap-1 rounded-lg border border-zinc-700 p-2">
        <strong className="break-words">{row.brand}</strong><span className="text-sm">{row.available_quantity>0?inventoryCount(row.available_quantity):'0 pairs available'}</span>
      </Link></li>)}
    </ul>:<p>Brand inventory is temporarily unavailable.</p>}
  </details>;
}

function StyleCard({style,href}:{style:LibraryStyle;href:string}){
  const description=productDescription(style.description);
  return <article id={'style-'+style.id} className="panel min-w-0 scroll-mt-24 space-y-2">
    <ProductPhoto path={style.reference_photo_path} alt={[style.brand,style.model,style.colorway].filter(Boolean).join(' ')+' approved reference'}/>
    <h2 className="!text-base"><Link prefetch={false} href={href} className="break-words underline decoration-[#F58426]">{[style.brand,style.model].filter(Boolean).join(' ')}</Link></h2>
    {style.colorway&&<p className="break-words text-sm">{style.colorway}</p>}
    {style.style_code&&<p className="break-words text-xs">Style code / SKU: {style.style_code}</p>}
    {description&&<p className="line-clamp-2 break-words text-sm">{description}</p>}
    <p className="text-sm">Original U.S. retail: {retailPrice(style.retail_price_cents)}</p>
    <p className="text-sm font-semibold text-[#F58426]">{inventoryCount(style.available_quantity)}</p>
  </article>;
}
