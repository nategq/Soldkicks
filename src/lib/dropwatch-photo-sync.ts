import {admin} from '@/lib/server';
import {getDropwatchRssPhotoCandidates} from './dropwatch-rss-photos';
import {licensedRssPublishers} from './dropwatch-photo-rights';
import {dropwatchUpcomingWindow} from './dropwatch-calendar';

export async function discoverDropwatchPhotos(client:ReturnType<typeof admin>,date=new Date()){
  const {start,through}=dropwatchUpcomingWindow(date);
  const {data,error}=await client.from('releases').select('id,brand,brand_key,style_key,model_name,colorway')
    .eq('published',true).is('image_path',null).is('image_url',null).not('release_date','is',null)
    .gte('release_date',start).lte('release_date',through)
    .or('release_at.is.null,release_at.gt.'+date.toISOString())
    .order('release_date').order('id').limit(1000)
    .abortSignal(AbortSignal.timeout(5000));
  if(error)throw error;
  const rows=(data??[]) as {id:string;brand:string;brand_key:string;style_key:string;model_name:string;colorway:string|null}[];
  if(!rows.length)return 0;
  const groups=new Map<string,typeof rows>();
  for(const row of rows){
    const group=groups.get(row.style_key)??[];
    group.push(row);
    groups.set(row.style_key,group);
  }
  const permitted=licensedRssPublishers();
  const identities=rows.map(row=>({styleCode:row.style_key,brand:row.brand,model:row.model_name,colorway:row.colorway}));
  const matches=await getDropwatchRssPhotoCandidates([...groups.keys()],permitted,identities);
  const now=date.toISOString();
  const discovery=rows.flatMap(row=>{
    const match=matches.get(row.style_key);
    return match&&groups.get(row.style_key)?.length===1?[{
      evidence:match.evidence,
      candidate:{release_id:row.id,brand_key:row.brand_key,style_key:row.style_key,
        image_url:match.imageUrl,article_url:match.articleUrl,publisher:match.publisher,found_at:now},
    }]:[];
  });
  if(!discovery.length)return 0;
  const candidates=discovery.map(({candidate})=>candidate);
  const {error:writeError}=await client.from('dropwatch_rss_photo_candidates')
    .upsert(candidates,{onConflict:'release_id'}).abortSignal(AbortSignal.timeout(5000));
  if(writeError)throw writeError;
  const selected=discovery.filter(row=>row.evidence==='image-sku'&&permitted.includes(row.candidate.publisher))
    .map(({candidate:{release_id,image_url,article_url,publisher}})=>({release_id,image_url,article_url,publisher}));
  if(selected.length){
    // Bind exact image/article evidence to the saved candidate and recheck monthly
    // rank in the same SQL statement. Never fall back to the release-ID RPC.
    const {error:permissionError}=await client.rpc('dropwatch_auto_rss_exact_photos',{selected,permitted})
      .abortSignal(AbortSignal.timeout(5000));
    if(permissionError&&permissionError.code!=='42883'&&permissionError.code!=='PGRST202')throw permissionError;
  }
  return candidates.length;
}

