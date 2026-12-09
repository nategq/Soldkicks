import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
import {cookies} from 'next/headers';
import {buyerAuthCheck} from '@/lib/soldkicks-pr155-qa-buyer-auth.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
function sandboxClient(admin:boolean){
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const service=process.env.SUPABASE_SERVICE_ROLE_KEY;
  const publicKey=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(url!=='https://uorfkmptxsgwdkezacyc.supabase.co'||!service||!publicKey||service===publicKey)throw Error('Sandbox unavailable');
  return createClient(url,admin?service:publicKey,opts);
}
function run(request:Request){
  return buyerAuthCheck(request,{
    env:process.env,
    async claimOnce(scope:{origin:string;platform:string;opHash:string}){
      const {data,error}=await sandboxClient(true).rpc('soldkicks_auction_multi_test_claim_buyer_auth_check',{
        p_origin:scope.origin,p_platform:scope.platform,p_hash:scope.opHash,
      });
      return !error&&data===true;
    },
    async claimBrowserOnce(scope:{origin:string;platform:string;opHash:string},slot:string){
      const {data,error}=await sandboxClient(true).rpc('soldkicks_auction_multi_test_claim_buyer_browser_login',{
        p_origin:scope.origin,p_platform:scope.platform,p_hash:scope.opHash,p_slot:slot,
      });
      return !error&&data===true;
    },
    async makeBrowserBuyer(){
      const jar=await cookies();
      const url=process.env.NEXT_PUBLIC_SUPABASE_URL,pk=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if(url!=='https://uorfkmptxsgwdkezacyc.supabase.co'||!pk)throw Error('Invalid Sandbox');
      return createServerClient(url,pk,{cookies:{
        getAll:()=>jar.getAll(),
        setAll:(values)=>{for(const {name,value,options} of values)jar.set(name,value,{...options,secure:true,httpOnly:true,sameSite:'lax',maxAge:value?900:0});},
      }}).auth;
    },
    makeAdmin:()=>sandboxClient(true).auth.admin,
    makeBuyer:()=>sandboxClient(false).auth,
  });
}
export const GET=run;
export const POST=run;
