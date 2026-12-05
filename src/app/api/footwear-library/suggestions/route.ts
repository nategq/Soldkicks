import {createHmac} from 'node:crypto';
import {isIP} from 'node:net';
import {z} from 'zod';
import {footwearLibrarySuggestionsEnabled} from '@/lib/footwear-library-rollout';
import {boundedScanBody,scanClientKey} from '@/lib/public-smartscan';
import {admin,endpoint,RequestError} from '@/lib/server';

const name=(max:number)=>z.string().trim().min(1).max(max).refine(s=>!/[<>\u0000-\u001f]/u.test(s));
const input=z.object({
 brand:name(64),
 model:name(100),
 styleCode:z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,31}$/).optional(),
}).strict();

export const POST=endpoint(async request=>{
 if(!footwearLibrarySuggestionsEnabled())throw new RequestError('Footwear Library is not available here.',404);
 if(!request.headers.get('content-type')?.startsWith('application/json'))throw new RequestError('Invalid request data.',415);
 const raw=await boundedScanBody(request,1024);
 if(raw===null)throw new RequestError('The suggestion is too long.',413);
 const {brand,model,styleCode}=input.parse(JSON.parse(raw));
 const secret=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!secret)throw new RequestError('Catalog suggestions are temporarily unavailable.',503);
 const forwarded=process.env.VERCEL==='1'?request.headers.get('x-vercel-forwarded-for')?.trim():null;
 const key=scanClientKey(secret,'library:'+(forwarded&&isIP(forwarded)?forwarded:'shared'));
 const identity=[brand,styleCode??model].map(s=>s.normalize('NFKC').toLowerCase().replace(/[\s-]+/g,'')).join(':');
 const hash=createHmac('sha256',secret).update('library-v1:'+identity).digest('base64url');
 const {data,error}=await admin().rpc('footwear_library_suggest',{
   p_client:key,p_identity:hash,p_brand:brand,p_model:model,p_style:styleCode?.toUpperCase()??null,
 });
 if(error)throw error;
 if(data==='full')throw new RequestError('The review queue is busy. Try again tomorrow.',429);
 if(data!=='queued')throw new RequestError('The suggestion could not be submitted.',400);
 return {status:'queued'};
},true);
