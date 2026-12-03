import {admin} from '@/lib/server';
import {isDropwatchRssPhotoUrl} from '@/lib/dropwatch-rss-photos';

const messages:Record<string,string>={
  approved:'The RSS photo is approved for display on SoldKicks.',
  removed:'The RSS photo was removed from the calendar.',
  invalid:'Confirm this is the exact shoe and you have permission to use the photo.',
  stale:'The suggested photo changed. Review the new suggestion before approving.',
  error:'Could not update the RSS photo. Make sure the calendar migration is installed.',
};

export default async function RssPhotoReview({id,status}:{id:string;status?:string}){
  const client=admin();
  const [{data:row,error:releaseError},{data:candidate,error:candidateError}]=await Promise.all([
    client.from('releases').select('image_url,brand_key,style_key').eq('id',id).maybeSingle(),
    client.from('dropwatch_rss_photo_candidates').select('image_url,article_url,publisher,style_key,brand_key').eq('release_id',id).maybeSingle(),
  ]);
  const match=Boolean(candidate&&row&&candidate.style_key===row.style_key&&candidate.brand_key===row.brand_key);
  const message=status&&Object.hasOwn(messages,status)?messages[status]:null;
  return <section id="rss-photo-review" className="panel space-y-3">
    <h2>RSS photo review</h2>
    {message&&<p role={status==='approved'||status==='removed'?'status':'alert'}>{message}</p>}
    {releaseError||candidateError?<p className="muted">Photo review is unavailable. Install the calendar migration before enabling it.</p>:null}
    {row?.image_url&&<form action="/api/admin/dropwatch/rss-photo" method="post" className="space-y-2">
      <input type="hidden" name="release_id" value={id}/>
      <input type="hidden" name="action" value="remove"/>
      <p className="muted">An RSS photo is approved for this release. Your uploaded photo takes priority.</p>
      <button type="submit">Remove approved RSS photo</button>
    </form>}
    {match&&candidate&&isDropwatchRssPhotoUrl(candidate.image_url)&&candidate.article_url.startsWith('https://')&&candidate.image_url!==row?.image_url?
      <form action="/api/admin/dropwatch/rss-photo" method="post" className="grid gap-3">
        <input type="hidden" name="release_id" value={id}/>
        <input type="hidden" name="action" value="approve"/>
        <input type="hidden" name="image_url" value={candidate.image_url}/>
        <input type="hidden" name="article_url" value={candidate.article_url}/>
        <p className="muted">Suggested by {candidate.publisher}. A feed listing does not grant permission to reuse an image.</p>
        <div className="flex flex-wrap gap-3">
          <a href={candidate.article_url} target="_blank" rel="noopener noreferrer">Open source article</a>
          <a href={candidate.image_url} target="_blank" rel="noopener noreferrer">Inspect exact photo</a>
        </div>
        <label className="flex items-start gap-2"><input type="checkbox" className="w-auto shrink-0" name="permission" required/>I verified this photo shows the exact release and have permission to serve it on SoldKicks.</label>
        <div><button type="submit" className="primary">Approve RSS photo</button></div>
      </form>:!row?.image_url&&!candidateError&&!releaseError?<p className="muted">No matching RSS photo yet. You can still upload a permitted photo above.</p>:null}
  </section>;
}
