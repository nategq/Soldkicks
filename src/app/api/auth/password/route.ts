import {z} from 'zod';
import {db,validRequestOrigin} from '@/lib/server';
import {recordPasswordAttempt} from '@/lib/account-support-events';

const credentials=z.object({email:z.string().trim().toLowerCase().email().max(254),password:z.string().min(1).max(4096)}).strict();
const respond=(body:object,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});

export async function POST(request:Request){
  if(!validRequestOrigin(request)) return respond({error:'Invalid request origin'},403);
  if(Number(request.headers.get('content-length'))>24000) return respond({error:'Invalid sign-in details'},400);
  let input:unknown;
  try{input=await request.json();}
  catch{return respond({error:'Invalid sign-in details'},400);}
  const parsed=credentials.safeParse(input);
  if(!parsed.success) return respond({error:'Enter a valid email and password.'},400);
  const {email,password}=parsed.data;
  const {error,data}=await (await db()).auth.signInWithPassword({email,password});
  if(!error&&data.session){
    await recordPasswordAttempt(email,true);
    return respond({signedIn:true});
  }
  if(error?.code==='over_request_rate_limit'||error?.status===429){
    // Keep the original browser path available if shared server egress is throttled.
    // Supabase applies its standard per-client limit on that path.
    return respond({retryDirect:true},429);
  }
  if(error?.code==='invalid_credentials'||error?.code==='email_not_confirmed'){
    await recordPasswordAttempt(email,false);
    return respond({error:error.code==='email_not_confirmed'
      ?'Check your inbox to verify your email before signing in.'
      :'Email or password did not match.'},401);
  }
  return respond({error:'Could not sign in right now. Try again in a moment.'},503);
}
