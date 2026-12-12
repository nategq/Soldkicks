import {ordinarySandboxOnboarding,ordinarySandboxScopeAvailable,ordinarySandboxExpectedOrigin} from './ordinary-seller-sandbox-onboarding.mjs';

export const ordinarySandboxLedgerRole='soldkicks_ordinary_sandbox_runtime';
const scopeHost='https://uorfkmptxsgwdkezacyc.supabase.co';
const rpc=scopeHost+'/rest/v1/rpc/ordinary_marketplace_sandbox_v1';
const statusStates=['not_started','requirements_pending','sandbox_verified'];
const expectedAudience='authenticated';
const callback='/api/stripe/ordinary-seller-sandbox/return';

/** This is only a boundary check. PostgREST independently verifies the JWT signature before executing any query. */
export function ordinarySandboxLedgerTokenOK(token,actor,now=Date.now()){
 if(typeof token!=='string'||token.length>2200||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return false;
 try{
  const [header,body]=token.split('.');
  const h=JSON.parse(Buffer.from(header,'base64url').toString('utf8'));
  const claims=JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
  const n=Math.floor(now/1000);
  return h?.alg==='HS256'&&claims?.role===ordinarySandboxLedgerRole&&claims.aud===expectedAudience&&claims.scope==='soldkicks_ordinary_sandbox'&&claims.sub===actor&&
    Number.isInteger(claims.iat)&&Number.isInteger(claims.exp)&&claims.iat<=n&&claims.exp>n&&claims.exp-claims.iat<=3600;
 }catch{return false;}
}

function privateHostedConfig(env,at){
 if(!ordinarySandboxScopeAvailable(env))return null;
 const token=env.SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT;
 const key=env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 const actor=env.SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID;
 if(!ordinarySandboxLedgerTokenOK(token,actor,at)||typeof key!=='string'||!key||key.length>2500||key===token||
   key===env.SUPABASE_SERVICE_ROLE_KEY||/^sb_secret_/.test(key)||
   Object.entries(env).some(([n,v])=>n!=='SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT'&&v===token))return null;
 // This API key must itself be a public publishable key or a legacy anon JWT.
 if(!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)){
  try{if(JSON.parse(Buffer.from(key.split('.')[1],'base64url').toString()).role!=='anon')return null;}
  catch{return null;}
 }
 return {actor,key,token};
}

export function ordinarySandboxHostedAvailable(env=process.env,at=Date.now()){
 return privateHostedConfig(env,at)!==null;
}

// The publication bridge gets a fixed endpoint and never receives a credential or arbitrary URL.
export function hostedOrdinarySandboxPublicationGateway({env=process.env,transport=fetch,now=Date.now}={}){
 const cfg=privateHostedConfig(env,now()), origin=ordinarySandboxExpectedOrigin(env);
 if(!cfg||!origin||env.SOLDKICKS_ORDINARY_SANDBOX_PUBLICATION!=='enabled')return null;
 return {
  origin,
  actor:cfg.actor,
  async call(actor,operation,body={}){
   if(actor!==cfg.actor||!['list','publish'].includes(operation)||!ordinarySandboxLedgerTokenOK(cfg.token,actor,now()))
    throw new Error('sandbox adapter unavailable');
   const response=await transport(scopeHost+'/rest/v1/rpc/ordinary_marketplace_sandbox_publish_v1',{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000),
    headers:{apikey:cfg.key,authorization:'Bearer '+cfg.token,'content-type':'application/json'},
    body:JSON.stringify({...body,p_operation:operation,p_actor:actor}),
   });
   if(!response.ok)throw new Error('sandbox adapter unavailable');
   return response.json();
  },
 };
}

export function hostedOrdinarySandboxHandler({env=process.env,viewer,stripeFactory,transport=fetch,now=Date.now}={}){
 const cfg=privateHostedConfig(env,now());
 if(!cfg)return ()=>Response.json({state:'disabled'},{status:404,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
 const {actor,key,token}=cfg;
 const call=async(op,id,params={})=>{
  if(id!==actor||!ordinarySandboxLedgerTokenOK(token,actor,now()))throw new Error('sandbox adapter unavailable');
  const response=await transport(rpc,{method:'POST',redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(5000),headers:{apikey:key,authorization:'Bearer '+token,'content-type':'application/json'},
    body:JSON.stringify({p_operation:op,p_actor:id,...params})});
  if(!response.ok)throw new Error('sandbox adapter unavailable');
  return response.json();
 };
 const onlyTrue=async(...args)=>await call(...args)===true;
 const handler=ordinarySandboxOnboarding({env,viewer,stripeFactory,now,
   mayEnroll:id=>onlyTrue('eligible',id),
   ledger:{
    reserve:(id,at)=>call('reserve',id,{p_now:at}),
    bind:(id,request,account)=>onlyTrue('bind',id,{p_request:request,p_account:account}),
    issue:(id,account,nonce,exp,at)=>onlyTrue('issue',id,{p_account:account,p_nonce:nonce,p_expires:exp,p_now:at}),
    consume:(id,account,nonce,exp,at)=>onlyTrue('consume',id,{p_account:account,p_nonce:nonce,p_expires:exp,p_now:at}),
    complete:(id,account,nonce,at)=>onlyTrue('complete',id,{p_account:account,p_nonce:nonce,p_now:at}),
    status:(id,at)=>call('status',id,{p_now:at}),
   },
 });
 return async request=>{
  const result=await handler(request);
  if(new URL(request.url).pathname!==callback||request.method!=='GET')return result;
  const responseState=(await result.clone().json()).state;
  if(!statusStates.includes(responseState)&&!['invalid_or_replayed','binding_unverified','unconfirmed','reconciliation_required'].includes(responseState))return result;
  const redirectHeaders=new Headers({'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',
    Location:ordinarySandboxExpectedOrigin(env)+'/sell/ordinary-sandbox?stripe=returned'});
  const cookie=result.headers.get('set-cookie');
  if(cookie)redirectHeaders.set('Set-Cookie',cookie);
  return new Response(null,{status:303,headers:redirectHeaders});
 };
}

