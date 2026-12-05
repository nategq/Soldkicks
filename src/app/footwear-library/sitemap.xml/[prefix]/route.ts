import {readFootwearLibrarySitemap} from '@/lib/footwear-library';
import {footwearLibraryEnabled,footwearLibraryIndexable,footwearLibraryPath} from '@/lib/footwear-library-rollout';

export const dynamic='force-dynamic';
const productRoot='https://soldkicks.com'+footwearLibraryPath+'/';

export async function GET(_request:Request,{params}:{params:Promise<{prefix:string}>}){
  if(!footwearLibraryEnabled()||!footwearLibraryIndexable())return new Response(null,{status:404});
  const {prefix}=await params;
  if(!/^[0-9a-f]{2}$/.test(prefix))return new Response(null,{status:404});
  let after:string|null=null;
  const parts:string[]=[];
  const batchSize=1000; // stays within the configured Supabase response limit
  try{
    while(parts.length<50000){
      const batch=await readFootwearLibrarySitemap(prefix,after,batchSize);
      if(batch.some((id,i)=>!id.startsWith(prefix)||(i>0&&id<=batch[i-1])||(after!==null&&id<=after))){
        throw new Error('Invalid sitemap keyset ordering');
      }
      parts.push(...batch.map(id=>'<url><loc>'+productRoot+id+'</loc></url>'));
      if(batch.length<batchSize)break;
      after=batch.at(-1)??null;
    }
    if(parts.length===50000&&after&&(await readFootwearLibrarySitemap(prefix,after,1)).length){
      // XML sitemap protocol limit, not a catalog record limit. Reserve deeper
      // subpartitions if a UUID shard outgrows a single published file.
      throw new Error('Footwear sitemap shard requires partition expansion');
    }
    return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+parts.join('')+'</urlset>',
      {headers:{'content-type':'application/xml; charset=utf-8','cache-control':'public, max-age=900'}});
  }catch{return new Response('Sitemap temporarily unavailable.',{status:503});}
}
