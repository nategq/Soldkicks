import {createHmac,randomUUID} from 'node:crypto';
import {ordinarySandboxExpectedOrigin} from './ordinary-seller-sandbox-onboarding.mjs';

const operations=Object.freeze({
 eligible:'BOTH',status:'GET',list:'GET',reserve:'POST',bind:'POST',issue:'POST',consume:'GET',complete:'GET',publish:'POST',edit:'POST',remove:'POST',
});
const id=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const domain='soldkicks.ordinary-sandbox.actor-proof.v1';
const originPath={
 status:'/api/stripe/ordinary-seller-sandbox/status',list:'/api/stripe/ordinary-seller-sandbox/publication',
 reserve:'/api/stripe/ordinary-seller-sandbox/start',bind:'/api/stripe/ordinary-seller-sandbox/start',issue:'/api/stripe/ordinary-seller-sandbox/start',
 consume:'/api/stripe/ordinary-seller-sandbox/return',complete:'/api/stripe/ordinary-seller-sandbox/return',
 publish:'/api/stripe/ordinary-seller-sandbox/publication',edit:'/api/stripe/ordinary-seller-sandbox/publication',
 remove:'/api/stripe/ordinary-seller-sandbox/publication',
};

const eligiblePaths=new Set(Object.values(originPath));
export function ordinarySandboxActorProofAvailable(env=process.env){
 const secret=env.SOLDKICKS_ORDINARY_SANDBOX_ACTOR_HMAC;
 return env.SOLDKICKS_ORDINARY_SANDBOX_ACTOR_SESSION_MODE==='enabled'&&env.SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT===undefined&&
   Boolean(ordinarySandboxExpectedOrigin(env))&&/^[-_a-zA-Z0-9]{43,128}$/.test(secret??'')&&
   !Object.entries(env).some(([name,value])=>name!=='SOLDKICKS_ORDINARY_SANDBOX_ACTOR_HMAC'&&value===secret);
}
/** Actor-session alternative proof, not a Supabase JWT signer or public endpoint. */
export async function issueOrdinarySandboxActorProof({env=process.env,request,operation,payload,verifiedSession,now=Date.now}={}){
 if(env.SOLDKICKS_ORDINARY_SANDBOX_ACTOR_SESSION_MODE!=='enabled'||env.SOLDKICKS_ORDINARY_SANDBOX_LEDGER_JWT!==undefined||
    typeof verifiedSession!=='function'||!Object.hasOwn(operations,operation))return null;
 const origin=ordinarySandboxExpectedOrigin(env), secret=env.SOLDKICKS_ORDINARY_SANDBOX_ACTOR_HMAC;
 if(!origin||!/^[-_a-zA-Z0-9]{43,128}$/.test(secret??'')||
    Object.entries(env).some(([name,value])=>name!=='SOLDKICKS_ORDINARY_SANDBOX_ACTOR_HMAC'&&value===secret))return null;
 const url=new URL(request.url), header=request.headers.get('origin');
 if(url.origin!==origin||url.search||
    (operation==='eligible'?(!eligiblePaths.has(url.pathname)||!['GET','POST'].includes(request.method)):
      url.pathname!==originPath[operation]||request.method!==operations[operation])||
    (request.method==='POST'||header!==null)&&header!==origin)return null;
 const at=Math.floor(now()/1000);
 const session=await verifiedSession();
 // The adapter must obtain the real cookie JWT and separately call Supabase getUser/getClaims,
 // then verify they describe the same verified, non-anonymous user and live session.
 if(session?.actor!==env.SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID||
    session.emailVerified!==true||session.anonymous!==false||session.claims?.sub!==session.actor||
    session.claims.role!=='authenticated'||session.claims.aud!=='authenticated'||session.claims.is_anonymous!==false||
    session.claims.iss!=='https://uorfkmptxsgwdkezacyc.supabase.co/auth/v1'||!id.test(session.claims.session_id??'')||
    !Number.isInteger(session.claims.exp)||session.claims.exp<=at||
    typeof session.token!=='string'||session.token.length>10000||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(session.token))
  return null;
 if(!payload||typeof payload!=='object'||Array.isArray(payload))return null;
 let body;try{body=JSON.stringify(payload);}catch{return null;}
 if(Buffer.byteLength(body,'utf8')>3600)return null;
 const attestation=env.VERCEL_GIT_COMMIT_SHA, expires=at+30, nonce=randomUUID();
 const envelope=[domain,origin,attestation,session.actor,session.claims.session_id,request.method,operation,String(expires),nonce].join('\n')+'\n'+body;
 return {token:session.token,proof:{actor:session.actor,origin,attestation,method:request.method,operation,expires,nonce,body,
   signature:createHmac('sha256',secret).update(envelope).digest('hex')}};
}
