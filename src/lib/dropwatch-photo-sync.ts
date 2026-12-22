import {admin} from '@/lib/server';
import {getDropwatchRssPhotoCandidates} from './dropwatch-rss-photos';
import {licensedRssPublishers} from './dropwatch-photo-rights';
import {easternCalendarDay} from './dropwatch-calendar';
import {readDropPhoto} from './dropwatch-photo-response';
import {isDropwatchRssPhotoUrl} from './dropwatch-rss-photos';

export async function discoverDropwatchPhotos(client:ReturnType<typeof admin>,date=new Date()){
  const start=easternCalendarDay(date);
  const {data,error}=await client.from('releases').select('id,brand,brand_key,style_key,model_name,colorway')
    .eq('published',true).is('image_path',null).is('image_url',null).is('rss_auto_image_url',null).not('release_date','is',null)
    .gte('release_date',start)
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
  const licensed=discovery.filter(row=>row.evidence==='image-sku'&&permitted.includes(row.candidate.publisher)&&isDropwatchRssPhotoUrl(row.candidate.image_url));
  // Only a verified, permitted image can be published. Keep broken or unlicensed
  // candidates private for future review. Bound each day's network work; this
  // does not limit catalog visibility, and already present photos are untouched.
  const selected: {release_id:string;image_url:string;article_url:string;publisher:string}[]=[];
  for(let offset=0;offset<licensed.length&&offset<24;offset+=6){
    const verified=await Promise.all(licensed.slice(offset,offset+6).map(async ({candidate:{release_id,image_url,article_url,publisher}})=>
      await readDropPhoto(image_url).catch(()=>null)?{release_id,image_url,article_url,publisher}:null));
    selected.push(...verified.filter((r):r is NonNullable<typeof r>=>r!==null));
  }
  if(selected.length){
    // Bind exact image/article evidence to the saved candidate. Never fall back
    // to any less restrictive or monthly-limited publication function.
    const {error:permissionError}=await client.rpc('dropwatch_auto_rss_verified_photos',{selected,permitted})
      .abortSignal(AbortSignal.timeout(5000));
    if(permissionError&&permissionError.code!=='42883'&&permissionError.code!=='PGRST202')throw permissionError;
  }
  return candidates.length;
}

