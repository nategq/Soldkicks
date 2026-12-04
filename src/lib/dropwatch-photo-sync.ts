import {admin} from '@/lib/server';
import {getDropwatchRssPhotoCandidates} from './dropwatch-rss-photos';
import {licensedRssPublishers} from './dropwatch-photo-rights';

export async function discoverDropwatchPhotos(client:ReturnType<typeof admin>){
  const year=Number(new Intl.DateTimeFormat('en-US',{year:'numeric',timeZone:'America/New_York'}).format(new Date()));
  const {data,error}=await client.from('releases').select('id,brand,brand_key,style_key,model_name,colorway')
    .eq('published',true).is('image_path',null).is('image_url',null).not('release_date','is',null)
    .gte('release_date',year+'-01-01').lt('release_date',(year+2)+'-01-01')
    .order('release_date',{ascending:false}).order('id').limit(1000)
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
  const now=new Date().toISOString();
  const candidates=rows.flatMap(row=>{
    const match=matches.get(row.style_key);
    return match&&groups.get(row.style_key)?.length===1?[{
      release_id:row.id,brand_key:row.brand_key,style_key:row.style_key,
      image_url:match.imageUrl,article_url:match.articleUrl,publisher:match.publisher,found_at:now,
    }]:[];
  });
  if(!candidates.length)return 0;
  const {error:writeError}=await client.from('dropwatch_rss_photo_candidates')
    .upsert(candidates,{onConflict:'release_id'}).abortSignal(AbortSignal.timeout(5000));
  if(writeError)throw writeError;
  if(permitted.length){
    const {data:ranked,error:rankError}=await client.rpc('dropwatch_current_month_slots').abortSignal(AbortSignal.timeout(4000));
    if(rankError)throw rankError;
    const first=new Set(((ranked??[]) as {target_id:string;slot_number:number}[]).filter(row=>row.slot_number<=25).map(row=>row.target_id));
    const ids=candidates.filter(candidate=>first.has(candidate.release_id)).map(candidate=>candidate.release_id);
    if(ids.length){
      const {error:permissionError}=await client.rpc('dropwatch_auto_rss_photos',{ids,permitted})
        .abortSignal(AbortSignal.timeout(5000));
      if(permissionError)throw permissionError;
    }
  }
  return candidates.length;
}
