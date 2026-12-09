import {createHash,timingSafeEqual} from 'node:crypto';
import {multiSellerSandboxStripePlatform,readMultiSellerSandboxGeneratedOrigin} from './soldkicks-multi-seller-auction-sandbox-origin.mjs';

export const checkPath='/api/internal/soldkicks-pr155-buyer-auth-check';
const buyers=Object.freeze([
  Object.freeze(['a0c5507c-c9ee-41c2-a75a-e9203b673dc6','nategq+soldkicks-preview-buyer-a@gmail.com']),
  Object.freeze(['af95767d-7e30-4074-b15b-e8c9cddefd1a','nategq+soldkicks-preview-buyer-b@gmail.com']),
]);
const header={'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
const json=(status,state,extra={})=>Response.json({state,...extra},{status,headers:header});
const sha=x=>createHash('sha256').update(x).digest();
const liveKey=/^(?:rk|sk|pk)_live_/;
export function qaBuyerCheckScope(env){
  const origin=readMultiSellerSandboxGeneratedOrigin(env);
  const opHash=env?.SOLDKICKS_PR155_QA_OPERATOR_SHA256;
  const stripeKey=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY;
  const publishable=env?.SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PUBLISHABLE_KEY;
  if(!origin||(env.VERCEL_TARGET_ENV&&env.VERCEL_TARGET_ENV!=='preview')||
    !/^[a-f0-9]{64}$/.test(opHash??'')||
    !/^rk_test_[A-Za-z0-9]{16,}$/.test(stripeKey??'')||!/^pk_test_[A-Za-z0-9]{16,}$/.test(publishable??'')||
    Object.entries(env).some(([k,v])=>/STRIPE/.test(k)&&typeof v==='string'&&liveKey.test(v)))return null;
  return {origin,platform:multiSellerSandboxStripePlatform,opHash};
}
async function readCredential(request){
  if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get('content-type')??'')||!request.body)return null;
  const reader=request.body.getReader();let length=0,body='';const decoder=new TextDecoder();
  while(true){
    const {done,value}=await reader.read();if(done)break;
    length+=value.byteLength;if(length>128){await reader.cancel();return null;}
    body+=decoder.decode(value,{stream:true});
  }
  const entries=[...new URLSearchParams(body+decoder.decode())];
  return entries.length===1&&entries[0][0]==='code'&&/^[a-f0-9]{64}$/.test(entries[0][1])?entries[0][1]:null;
}
export async function buyerAuthCheck(request,{env,claimOnce,makeAdmin,makeBuyer}){
  const scope=qaBuyerCheckScope(env),u=new URL(request.url);
  if(!scope||u.origin!==scope.origin||u.pathname!==checkPath||u.search)return json(404,'unavailable');
  if(request.method==='GET')return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>Sandbox buyer check</title><h1>Sandbox buyer session check</h1><form method="post"><label>One-time operator code <input type="password" autocomplete="off" name="code" required></label><button>Run session check</button></form>',{headers:{...header,'Referrer-Policy':'same-origin','Content-Type':'text/html; charset=utf-8'}});
  if(request.method!=='POST'||request.headers.get('origin')!==scope.origin)return json(404,'unavailable');
  const sessions=[];let checked=0,cleaned=0;
  try{
    const code=await readCredential(request);
    if(!code||!timingSafeEqual(sha(code),Buffer.from(scope.opHash,'hex')))return json(404,'unavailable');
    if(await claimOnce(scope)!==true)return json(409,'check_already_used_or_unavailable');
    const admin=makeAdmin();
    // generateLink can create a missing user. Precheck both UUIDs before requesting either link.
    for(const [id,email] of buyers){
      const {data,error}=await admin.getUserById(id),user=data?.user;
      if(error||user?.id!==id||user.email?.toLowerCase()!==email||!user.email_confirmed_at||user.is_anonymous!==false)throw Error();
    }
    for(const [id,email] of buyers){
      const g=await admin.generateLink({type:'magiclink',email}),hash=g.data?.properties?.hashed_token;
      if(g.error||g.data?.user?.id!==id||!hash)throw Error();
      const auth=makeBuyer();sessions.push(auth);
      const otp=await auth.verifyOtp({type:'magiclink',token_hash:hash});
      if(otp.error||otp.data?.user?.id!==id||!otp.data?.session)throw Error();
      const read=await auth.getUser();
      if(read.error||read.data?.user?.id!==id)throw Error();
      checked++;
    }
  }catch{/* Intentionally no provider errors, OTPs, cookies or tokens in logs or output. */}
  finally{
    for(const s of sessions){try{if(!(await s.signOut({scope:'local'})).error)cleaned++;}catch{}}
  }
  return checked===2&&cleaned===2
    ?json(200,'buyer_sessions_verified',{buyersVerified:2,sessionsRevoked:2,fullRehearsalPassed:false})
    :json(502,'buyer_session_check_failed',{buyersVerified:checked,sessionsRevoked:cleaned,fullRehearsalPassed:false});
}
