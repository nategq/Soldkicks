import {buyerReviewTags,type VerifiedReviewPage} from '@/lib/verified-buyer-review';

export function VerifiedStoreRating({page}:{page:VerifiedReviewPage|null}){
  if(!page)return null;
  if(!page.count)return page.verifiedStore
    ?<span className="inline-flex w-fit rounded-full border border-[#006BB6]/65 px-3 py-1 text-sm font-semibold text-sky-200">New Verified Store</span>
    :null;
  return <p className="text-sm font-semibold"><span aria-hidden="true" className="text-[#F58426]">★ </span>
    {page.average?.toFixed(1)} / 5 · {page.count} verified {page.count===1?'review':'reviews'}</p>;
}

export default function VerifiedBuyerReviews({page}:{page:VerifiedReviewPage|null}){
  if(!page)return null;
  return <section id="verified-buyer-reviews" aria-labelledby="verified-buyer-reviews-heading" className="panel space-y-3 border-[#006BB6]/35">
    <h2 id="verified-buyer-reviews-heading" className="!text-lg">Verified Buyer Reviews</h2>
    <VerifiedStoreRating page={page}/>
    {page.reviews.length===0&&<p className="muted text-sm">No verified reviews yet.</p>}
    <ul className="divide-y divide-zinc-700/70">{page.reviews.map((review,index)=><li key={review.date+'-'+index} className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-x-2 text-sm">
        <strong>{review.rating} / 5</strong><span className="text-sky-200">Verified Buyer</span>
        <time dateTime={review.date} className="muted">{review.date}</time>
      </div>
      {review.tags.length>0&&<ul className="flex flex-wrap gap-1 text-xs">
        {buyerReviewTags.filter(([key])=>review.tags.includes(key)).map(([key,label])=><li key={key} className="rounded-full border border-zinc-600 px-2 py-1">{label}</li>)}
      </ul>}
      {review.comment&&<p className="break-words whitespace-pre-wrap">{review.comment}</p>}
    </li>)}</ul>
  </section>;
}
