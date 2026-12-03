import {admin,validRequestOrigin,viewer} from '@/lib/server';
import {z} from 'zod';

const schema=z.object({
  id:z.string().uuid(),
  session_id:z.string().uuid(),
  path:z.string().regex(/^\/[a-zA-Z0-9/_-]*$/).max(200),
  source:z.enum(['Direct','TikTok','Instagram','Google Search','X/Twitter','Other']),
  duration_seconds:z.number().int().min(0).max(1800),
});

export async function POST(request:Request){
  if(!validRequestOrigin(request)) return new Response(null,{status:403});
  if(Number(request.headers.get('content-length')||0)>2048) return new Response(null,{status:413});
  try{
    const raw=await request.text();
    if(raw.length>2048) return new Response(null,{status:413});
    const data=schema.parse(JSON.parse(raw));
    if(data.path.startsWith('/admin')||data.path.startsWith('/api')) return new Response(null,{status:204});
    const store=/^\/sellers\/([a-f0-9-]{36})$/i.exec(data.path);
    if(store){
      const owner=store[1].toLowerCase();
      if(process.env.VERCEL_ENV==='preview'||(await viewer())?.id===owner) return new Response(null,{status:204});
      data.path='/sellers/'+owner;
    }
    const {error}=await admin().from('page_views').upsert(data,{onConflict:'id'});
    return new Response(null,{status:error?503:204});
  }catch{
    return new Response(null,{status:400});
  }
}
