import 'server-only';
import Link from 'next/link';
import {admin} from '@/lib/server';
import {isStockXImageUrl} from '@/lib/dropwatch-stockx-client';
import {stockXPhotosLicensed} from '@/lib/dropwatch-photo-rights';

const anchor='stockx-photo-review';
const action='/api/admin/dropwatch/stockx-photo';
const messages:Record<string,string>={
  approved:'StockX photo approved for this release.',
  removed:'The approved StockX photo was removed from this release.',
  invalid:'Confirm that the photo shows this exact release and you have permission to publish it.',
  stale:'This saved photo changed or is no longer available. Check the candidate again.',
  error:'Could not update the StockX photo. Try again.',
};

type QueueRow={target_id:string;brand:string;model_name:string;style_code_sku:string;approved?:boolean};
export async function StockXPhotoQueue(){
  const {data,error}=await admin().rpc('dropwatch_list_stockx_photo_reviews').abortSignal(AbortSignal.timeout(4000));
  const rows=(Array.isArray(data)?data:[]) as QueueRow[];
  return <section id={anchor} className="panel scroll-mt-24 space-y-3">
    <h2>StockX photo review</h2>
    <p className="muted text-sm">Review saved studio photos by exact style code. Only approve a photo you have permission to publish on SoldKicks.</p>
    {error?<p role="status" className="muted text-sm">Saved photos are temporarily unavailable.</p>:rows.length?
      <ul className="divide-y divide-zinc-700">
        {rows.map(row=><li key={row.target_id} className="py-2">
          <Link href={'/admin/dropwatch?edit='+encodeURIComponent(row.target_id)+'#'+anchor}>{row.brand} {row.model_name}</Link>
          <p className="muted text-sm">{row.style_code_sku}{row.approved?' · Approved':' · Ready to review'}</p>
        </li>)}
      </ul>:<p className="muted text-sm">No saved exact-SKU photos are ready for review.</p>}
  </section>;
}

export default async function StockXPhotoReview({id,status}:{id:string;status?:string}){
  const client=admin();
  const {data:release,error:releaseError}=await client.from('releases')
    .select('brand_key,style_key,stockx_image_url,published,image_path').eq('id',id)
    .abortSignal(AbortSignal.timeout(4000)).maybeSingle();
  const styleKey=release?.style_key?.replace(/[^A-Z0-9]/g,'');
  const result=release?.brand_key&&styleKey?await client.from('dropwatch_stockx_catalog')
    .select('candidate:product->>stockx_photo_candidate_url').eq('brand_key',release.brand_key).eq('style_key',styleKey)
    .abortSignal(AbortSignal.timeout(4000)).maybeSingle():null;
  const candidate=result?.data?.candidate;
  const validCandidate=typeof candidate==='string'&&isStockXImageUrl(candidate)?candidate:null;
  const approved=typeof release?.stockx_image_url==='string'&&isStockXImageUrl(release.stockx_image_url);
  const enabled=stockXPhotosLicensed();
  const display=approved&&enabled&&release?.published&&!release?.image_path;
  const message=status&&Object.hasOwn(messages,status)?messages[status]:null;
  return <section id={anchor} className="panel scroll-mt-24 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2>StockX photo review</h2>
      <Link href={'/admin/dropwatch#'+anchor} className="text-sm">All saved photos</Link>
    </div>
    {message&&<p role={status==='approved'||status==='removed'?'status':'alert'}>{message}</p>}
    {releaseError||result?.error?<p className="muted text-sm">Saved photos are temporarily unavailable.</p>:null}
    {!enabled&&<p className="muted text-sm">Public display is turned off in production settings; approval alone will not make this image public.</p>}
    {approved&&<form action={action} method="post" className="space-y-2">
      <input type="hidden" name="release_id" value={id}/>
      <input type="hidden" name="action" value="remove"/>
      <p className="muted text-sm">{display?'An approved StockX photo is set for this release.':
        'A StockX photo is approved. An uploaded photo takes priority, and drafts are not public.'}</p>
      <button type="submit">Remove approved StockX photo</button>
    </form>}
    {validCandidate&&validCandidate!==release?.stockx_image_url?<form action={action} method="post" className="grid gap-3">
      <input type="hidden" name="release_id" value={id}/>
      <input type="hidden" name="action" value="approve"/>
      <input type="hidden" name="image_url" value={validCandidate}/>
      <p className="muted text-sm">This candidate matched the release’s brand and style code. A StockX listing does not itself grant commercial reuse rights.</p>
      <a href={validCandidate} target="_blank" rel="noopener noreferrer">Inspect exact photo</a>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="w-auto shrink-0" name="permission" required/>
        I verified this photo shows the exact release and have permission from the rights holder to publish it on SoldKicks.
      </label>
      <div><button type="submit" className="primary">Approve StockX photo</button></div>
    </form>:!approved&&!releaseError&&!result?.error?<p className="muted text-sm">No saved exact-SKU StockX photo for this release yet.</p>:null}
  </section>;
}
