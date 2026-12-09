import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
import {cookies} from 'next/headers';
import {runQaCompetingBids,settleDueQaRounds} from '@/lib/soldkicks-pr155-qa-dual-session.mjs';
import {multiSellerAuctionSandboxRuntime} from '@/lib/soldkicks-multi-seller-auction-sandbox-runtime';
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
const actors=[
  ['a0c5507c-c9ee-41c2-a75a-e9203b673dc6','nategq+soldkicks-preview-buyer-a@gmail.com'],
  ['af95767d-7e30-4074-b15b-e8c9cddefd1a','nategq+soldkicks-preview-buyer-b@gmail.com'],
  ['19ea7346-52ca-45c4-a575-f898fd04ed5d','nategq+soldkicks-preview-host@gmail.com'],
  ['896d353c-2422-4a5e-9f5e-a4e276fc514b','qa-open-auctions-seller-b@soldkicks-sandbox.invalid']
];
async function operatorStage(scope:{origin:string;platform:string;opHash:string},stage:string){
  const rt=multiSellerAuctionSandboxRuntime;
  const args={p_origin:scope.origin,p_platform:scope.platform,p_hash:scope.opHash};
  const proveOperator=async()=>await rt.rpc('soldkicks_auction_multi_test_claim_operator_stage',{...args,p_stage:stage})===true;
  if(stage==='settlement')return settleDueQaRounds({...rt,proveOperator,readDue:()=>rt.rpc(
    'soldkicks_auction_multi_test_operator_due_rounds',{p_origin:scope.origin,p_platform:scope.platform})});
  if(stage!=='bidding')return {state:'unavailable'};
  const admin=sandboxClient(true).auth.admin;
  const sessions:ReturnType<typeof sandboxClient>['auth'][]=[];
  try{
    for(const [id,email] of actors){
      const {data,error}=await admin.getUserById(id),u=data?.user;
      if(error||u?.id!==id||u.email?.toLowerCase()!==email||!u.email_confirmed_at||u.is_anonymous!==false)
        throw Error('Invalid Sandbox identity');
    }
    if(!await proveOperator())return {state:'unavailable'};
    for(const [id,email] of actors){
      const g=await admin.generateLink({type:'magiclink',email});
      if(g.error||g.data?.user?.id!==id||!g.data?.properties?.hashed_token)throw Error('Sandbox auth failed');
      const auth=sandboxClient(false).auth;sessions.push(auth);
      const o=await auth.verifyOtp({type:'magiclink',token_hash:g.data.properties.hashed_token});
      if(o.error||o.data?.user?.id!==id||!o.data?.session)throw Error('Sandbox session failed');
    }
    return await runQaCompetingBids({...rt,sessions,proveOperator:async()=>true});
  }finally{await Promise.allSettled(sessions.map(a=>a.signOut({scope:'local'})));}
}
function run(request:Request){
  return buyerAuthCheck(request,{
    env:process.env,runStage:operatorStage,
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
