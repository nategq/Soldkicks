import {createClient} from '@supabase/supabase-js';
import {dropWatchFeedPageSize,formatDropWatchRelease,jsonFeed,rssFeed,type FeedRelease} from './dropwatch-feed-format';

export async function dropWatchFeed(request:Request,format:'json'|'xml'){
  const requestedPage=new URL(request.url).searchParams.get('page')??'1';
  if(!/^[1-9]\d{0,3}$/.test(requestedPage))return new Response('Invalid feed page',{status:400});
  const page=Number(requestedPage);
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!url||!key)return new Response('DropWatch feed temporarily unavailable',{status:503});
  try{
    // Always read with the anonymous role. This response must be identical for every caller.
    const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
    const offset=(page-1)*dropWatchFeedPageSize;
    const {data,error}=await client.from('releases')
      .select('id,brand,model_name,colorway,style_code_sku,release_date,release_at,status,retail_price_cents,image_path,featured,updated_at')
      .eq('published',true).eq('calendar_archive',false).order('updated_at',{ascending:false}).order('id')
      .range(offset,offset+dropWatchFeedPageSize).abortSignal(AbortSignal.timeout(5000));
    if(error)throw error;
    const rows=(data??[]) as FeedRelease[];
    const more=rows.length>dropWatchFeedPageSize&&page<9999;
    const items=rows.slice(0,dropWatchFeedPageSize).flatMap(row=>{
      const release=formatDropWatchRelease(row,url);
      return release?[release]:[];
    });
    const headers={'Cache-Control':'public, max-age=0, s-maxage=30','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'};
    return format==='json'
      ?Response.json(jsonFeed(items,page,more),{headers:{...headers,'Content-Type':'application/feed+json; charset=utf-8'}})
      :new Response(rssFeed(items,page,more),{headers:{...headers,'Content-Type':'application/rss+xml; charset=utf-8'}});
  }catch{
    return new Response('DropWatch feed temporarily unavailable',{status:503,headers:{'Retry-After':'60','Cache-Control':'no-store'}});
  }
}
