import {isIP} from 'node:net';
import {admin,RequestError,validRequestOrigin} from './server';
import {boundedScanBody,scanClientKey} from './public-smartscan';

export async function publicScanRequest(request:Request,kind:'lookup'|'feedback',limit:number){
  if(!validRequestOrigin(request))throw new RequestError('Invalid request origin',403);
  // This QA branch inherits the project's Preview defaults unless explicitly
  // rebound. Fail before touching Supabase when those defaults point at live data.
  if(process.env.VERCEL_ENV==='preview'&&process.env.VERCEL_GIT_COMMIT_REF==='soldkicks-smartscan-upgrade'
      && process.env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co')
    throw new RequestError('SmartScan QA is not connected to its isolated Sandbox.',503);
  const secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret||!process.env.NEXT_PUBLIC_SUPABASE_URL)throw new RequestError('Scan lookup is temporarily unavailable.',503);
  const forwarded=process.env.VERCEL==='1'?request.headers.get('x-vercel-forwarded-for')?.trim():null;
  const key=scanClientKey(secret,forwarded&&isIP(forwarded)?forwarded:'shared');
  const raw=await boundedScanBody(request,limit);
  if(raw===null)throw new RequestError('Scan request is too large.',413);
  const client=admin();
  const {data,error}=await client.rpc('public_smartscan_admit',{p_client:key,p_kind:kind});
  if(error)throw error;
  if(data!==true)throw new RequestError('Too many scan requests. Try again in a minute.',429);
  return {client,key,secret,payload:JSON.parse(raw)};
}
