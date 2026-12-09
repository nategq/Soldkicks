import {createClient} from '@supabase/supabase-js';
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
    makeAdmin:()=>sandboxClient(true).auth.admin,
    makeBuyer:()=>sandboxClient(false).auth,
  });
}
export const GET=run;
export const POST=run;
