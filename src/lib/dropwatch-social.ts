import 'server-only';
import {admin} from '@/lib/server';

type SocialJob={id:string;release_id:string;destination_version:string;kind:'published'|'featured'|'manual';attempts:number};
type SocialRelease={
  id:string; brand:string; model_name:string; colorway:string|null; style_code_sku:string;
  release_date:string|null; release_at:string|null; status:string; featured:boolean;
  image_path:string|null; retail_price_cents:number|null;
};
const launchFormat=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'});
const daysFormat=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'medium'});
const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const photoPath=/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(?:jpg|png|webp)$/i;

export function parseSocialWebhook(value:string){
  if(!value||value.length>2000||/[\s\\]/u.test(value))return null;
  try{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash)return null;
    const n8n=/^[a-z0-9][a-z0-9-]*\.app\.n8n\.cloud$/.test(url.hostname)&&/^\/webhook\/[a-zA-Z0-9_/%.-]+$/.test(url.pathname);
    const make=/^hook(?:\.[a-z0-9-]+)?\.make\.com$/.test(url.hostname)&&/^\/[a-zA-Z0-9_-]+$/.test(url.pathname);
    return n8n||make?url:null;
  }catch{return null;}
}

function captionLine(s:string){return s.replace(/\s+/g,' ').trim();}
function cap(s:string,length:number){const chars=Array.from(s);return chars.length<=length?s:chars.slice(0,length-1).join('')+'…';}

function buildPayload(job:SocialJob,drop:SocialRelease,imageUrl:string|null){
  const releaseUrl='https://soldkicks.com/releases/'+drop.id;
  const name=captionLine(drop.brand+' '+drop.model_name);
  const confirmed=drop.status==='confirmed';
  const schedule=confirmed&&drop.release_at
    ?launchFormat.format(new Date(drop.release_at))+' ET'
    :drop.release_date?daysFormat.format(new Date(drop.release_date))+(confirmed?' · time TBD':' · unconfirmed'):'Date TBD';
  const price=drop.retail_price_cents===null?null:usd.format(drop.retail_price_cents);
  const headline=confirmed?'DropWatch™: ':'DropWatch™ rumor: ';
  const caption=[headline+name,drop.colorway,schedule,price?price+' US retail':null,
    'Style: '+drop.style_code_sku,releaseUrl,'#SoldKicks #DropWatch'].filter(Boolean).join('\n');
  return {
    schemaVersion:1,eventId:job.id,event:'dropwatch.release.'+job.kind,caption,
    captions:{instagram:caption,facebook:caption,x:cap(headline+name+' · '+schedule+' · '+(price?price+' US retail · ':'')+drop.style_code_sku,165)+'\n'+releaseUrl+'\n#SoldKicks'},
    release:{...drop,image_path:undefined,releaseUrl,imageUrl,market:'US',currency:'USD'},
  };
}

async function deliver(job:SocialJob){
  if(!uuid.test(job.id)||!uuid.test(job.release_id))return;
  const client=admin();
  const [{data:settings,error:settingsError},{data:drop,error:dropError}]=await Promise.all([
    client.from('dropwatch_social_settings').select('webhook_url').eq('id',true).eq('enabled',true)
      .eq('destination_version',job.destination_version).maybeSingle(),
    client.from('releases').select('id,brand,model_name,colorway,style_code_sku,release_date,release_at,status,featured,image_path,retail_price_cents')
      .eq('id',job.release_id).eq('published',true).maybeSingle(),
  ]);
  const retryState=job.attempts>=5?'failed':'pending';
  let state:string=retryState;
  if(!settingsError&&!dropError){
    const target=typeof settings?.webhook_url==='string'?parseSocialWebhook(settings.webhook_url):null;
    if(!target||!drop){
      state='skipped';
    }else{
      try{
        const imageUrl=drop.image_path&&photoPath.test(drop.image_path)
          ?client.storage.from('dropwatch-images').getPublicUrl(drop.image_path).data.publicUrl:null;
        const response=await fetch(target,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
          headers:{'Content-Type':'application/json','Idempotency-Key':job.id},
          body:JSON.stringify(buildPayload(job,drop as SocialRelease,imageUrl))});
        if(response.ok)state='sent';
        else if(response.status>=400&&response.status<500&&![408,425,429].includes(response.status))state='failed';
        void response.body?.cancel().catch(()=>{});
      }catch{ /* Keep transient failures pending without logging sensitive webhook URLs. */ }
    }
  }
  const {error}=await client.from('dropwatch_social_outbox').update({state,
    next_at:new Date(Date.now()+Math.min(2**job.attempts,120)*60_000).toISOString()})
    .eq('id',job.id).eq('state','processing').eq('attempts',job.attempts);
  if(error)console.warn('DropWatch could not update webhook delivery state');
}

export async function dispatchDropwatchSocial(maxBatches=1){
  if(process.env.VERCEL_ENV!=='production'||!process.env.SUPABASE_SERVICE_ROLE_KEY)return;
  try{
    for(let i=0;i<maxBatches;i++){
      const {data,error}=await admin().rpc('dropwatch_social_claim');
      if(error)throw error;
      if(!Array.isArray(data)||!data.length)break;
      await Promise.allSettled((data as SocialJob[]).map(deliver));
      if(data.length<5)break;
    }
  }catch{console.warn('DropWatch social queue is unavailable');}
}
