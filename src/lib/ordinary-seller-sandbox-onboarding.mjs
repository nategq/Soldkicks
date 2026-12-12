import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {dedicatedSellerFixtures} from './soldkicks-sandbox-dedicated-sellers.mjs';

export const ordinarySandboxScope='soldkicks_ordinary_fixed_price_sandbox_v1';
const platform='acct_1UhOA1LgC2aFSiLC';
const forbiddenAccounts=new Set([platform,'acct_1UhWcfL3kS8Xmdg8',...dedicatedSellerFixtures.map(x=>x.accountId)]);
const forbiddenActors=new Set(['f15640dd-29a2-41d7-b095-53af68694072','9ed2292f-23c8-45e7-befd-1af15b9d43f6',...dedicatedSellerFixtures.map(x=>x.sellerId)]);
const originPattern=/^https:\/\/soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const accountId=/^acct_[a-zA-Z0-9]{4,120}$/;
const base='/api/stripe/ordinary-seller-sandbox';
const stateCookie='__Host-skOrdinarySandbox';
const lifetime=10*60_000;
const reservationMaxAge=20*60*60_000;
const routingHeaders={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
function response(state,status=200,extras={},cookie){
 const headers={...routingHeaders};
 if(cookie)headers['Set-Cookie']=cookie;
 return Response.json({state,...extras},{status,headers});
}
function config(env){
 const origin='https://'+env.VERCEL_URL, key=env.SOLDKICKS_ORDINARY_SANDBOX_KEY;
 const secret=env.SOLDKICKS_ORDINARY_SANDBOX_STATE_SECRET, actor=env.SOLDKICKS_ORDINARY_SANDBOX_SELLER_ID;
 if(env.SOLDKICKS_ORDINARY_SANDBOX_ONBOARDING!=='enabled'||env.VERCEL_ENV!=='preview'||env.STRIPE_MODE!=='test'||
    env.VERCEL_GIT_COMMIT_REF!=='soldkicks-ordinary-sandbox-enrollment'||
    !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')||env.SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_SHA!==env.VERCEL_GIT_COMMIT_SHA||
    !originPattern.test(origin)||env.VERCEL_GIT_REPO_OWNER!=='nategq'||env.VERCEL_GIT_REPO_SLUG?.toLowerCase()!=='soldkicks'||
    env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co'||
    env.SOLDKICKS_ORDINARY_SANDBOX_ATTESTED_PLATFORM!==platform||
    !/^rk_test_[a-zA-Z0-9]{16,}$/.test(key??'')||!/^[-_a-zA-Z0-9]{43,128}$/.test(secret??'')||
    !uuid.test(actor??'')||forbiddenActors.has(actor)||
    [env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_PROFILE,env.SOLDKICKS_DIRECT_AUCTION_APPROVED_PROFILE,env.SOLDKICKS_LIVE_DIRECT_ONBOARDING_ALTERNATE_PROFILE].includes(actor)||
    Object.entries(env).some(([n,v])=>n!=='SOLDKICKS_ORDINARY_SANDBOX_KEY'&&v===key)||
    env.SOLDKICKS_DIRECT_AUCTION_REAL_MONEY==='approved'||env.SOLDKICKS_DIRECT_AUCTION_WORKER_MODE==='live'||
    env.SOLDKICKS_OPEN_SELLER_LIVE_ONBOARDING==='enabled')return null;
 return {origin,actor,key,secret};
}
export function ordinarySandboxExpectedOrigin(env=process.env){
 return config(env)?.origin??null;
}
export function ordinarySandboxScopeAvailable(env=process.env){
 return config(env)!==null;
}
export function ordinarySandboxEntryAvailable(user,env=process.env){
 const cfg=config(env);
 return Boolean(cfg&&user?.id===cfg.actor&&user.emailVerified===true&&user.isAnonymous===false);
}
function exactAccount(a,id,actor){
 return accountId.test(a?.id??'')&&!forbiddenAccounts.has(a.id)&&a.id===id&&
   (a.livemode===false||a.livemode===undefined)&&a.country==='US'&&
   a.metadata?.profile_id===actor&&a.metadata.soldkicks_ordinary_scope===ordinarySandboxScope&&
   a.metadata.soldkicks_direct_scope===undefined&&a.metadata.soldkicks_onboarding_scope===undefined&&
   ['standard','none'].includes(a.type)&&
   a.controller?.fees?.payer==='account'&&a.controller?.losses?.payments==='stripe'&&
   a.controller?.requirement_collection==='stripe'&&a.controller?.stripe_dashboard?.type==='full';
}
function ready(a){
 return a.charges_enabled===true&&a.payouts_enabled===true&&a.details_submitted===true&&
  a.capabilities?.card_payments==='active'&&a.capabilities?.transfers==='active'&&
  a.requirements?.disabled_reason===null&&['currently_due','past_due','pending_verification'].every(k=>Array.isArray(a.requirements[k])&&!a.requirements[k].length);
}
function mac(secret,value){return createHmac('sha256',secret).update(value).digest('base64url');}
function sign(secret,exp,nonce,actor,id){const raw=exp+'.'+nonce+'.'+actor+'.'+id;return raw+'.'+mac(secret,raw);}
function unpack(secret,token,now,cfg){
 const match=/^(\d{13})\.([a-f0-9-]{36})\.([a-f0-9-]{36})\.(acct_[a-zA-Z0-9]{4,120})\.([a-zA-Z0-9_-]{43})$/.exec(token??'');
 if(!match)return null;
 const [,exp,nonce,actor,id,sig]=match;
 const x=Number(exp);
 if(actor!==cfg.actor||!uuid.test(nonce)||x<=now||x>now+lifetime||forbiddenAccounts.has(id))return null;
 const expected=mac(secret,exp+'.'+nonce+'.'+actor+'.'+id);
 return timingSafeEqual(Buffer.from(expected),Buffer.from(sig))?{exp:x,nonce,id}:null;
}
function cookie(value,maxAge){return stateCookie+'='+value+'; Path=/; Max-Age='+maxAge+'; HttpOnly; Secure; SameSite=Lax';}
function readCookie(request){
 const values=(request.headers.get('cookie')??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(stateCookie+'='));
 return values.length===1?values[0].slice(stateCookie.length+1):null;
}
function exactLink(url){
 try{const u=new URL(url);return u.origin==='https://connect.stripe.com'&&u.pathname.startsWith('/setup/')&&!u.username&&!u.password&&!u.hash;}
 catch{return false;}
}

/**
 * Runtime wiring intentionally absent. Inject only a dedicated ordinary reservation ledger
 * (never writes marketplace_profiles or an auction ledger) and restricted Stripe SDK factory.
 * Ledger issue/consume are atomic compare-and-set, bound to actor, account and nonce.
 */
export function ordinarySandboxOnboarding({env=process.env,viewer,mayEnroll,ledger,stripeFactory,now=Date.now}={}){
 const cfg=config(env);
 const adapterReady=[viewer,mayEnroll,ledger?.reserve,ledger?.bind,ledger?.issue,ledger?.consume,ledger?.complete,stripeFactory].every(x=>typeof x==='function');
 return async request=>{
  if(!cfg||!adapterReady)return response('disabled',404);
  const u=new URL(request.url), start=u.pathname===base+'/start'&&request.method==='POST',
    returned=u.pathname===base+'/return'&&request.method==='GET',
    status=u.pathname===base+'/status'&&request.method==='GET', requestOrigin=request.headers.get('origin');
  if(u.origin!==cfg.origin||u.search||!start&&!returned&&!status||
     (start&&requestOrigin!==cfg.origin)||(!start&&requestOrigin&&requestOrigin!==cfg.origin)||
     (status&&!['same-origin','none',null].includes(request.headers.get('sec-fetch-site'))))return response('unavailable',404);
  try{
   const user=await viewer();
   if(user?.id!==cfg.actor||user.emailVerified!==true||user.isAnonymous!==false||
      await mayEnroll(cfg.actor)!==true)return response('unavailable',404);
   if(status){
    if(typeof ledger.status!=='function')return response('unavailable',503);
    const current=await ledger.status(cfg.actor,now());
    return ['not_started','requirements_pending','sandbox_verified'].includes(current)
      ?response(current):response('unavailable',503);
   }
   let stateToken;
   if(start){
    if(request.headers.get('content-type')!=='application/json')return response('invalid',400);
    const reader=request.body?.getReader();
    if(!reader)return response('invalid',400);
    let body='',bytes=0;
    const decoder=new TextDecoder('utf-8',{fatal:true});
    try{
      for(;;){const {value,done}=await reader.read();if(done)break;
        bytes+=value.byteLength;
        if(bytes>200){void reader.cancel().catch(()=>{});return response('invalid',400);}
        body+=decoder.decode(value,{stream:true});
      }
      body+=decoder.decode();
    }catch{return response('invalid',400);}finally{reader.releaseLock();}
    let data;try{data=JSON.parse(body);}catch{return response('invalid',400);}
    if(!data||Object.keys(data).sort().join(',')!=='consent,country'||
       data.consent!==ordinarySandboxScope||data.country!=='US')return response('invalid',400);
   }else{
    stateToken=unpack(cfg.secret,readCookie(request),now(),cfg);
    if(!stateToken)return response('invalid_or_replayed',409,{},cookie('',0));
   }
   if(returned&&!await ledger.consume(cfg.actor,stateToken.id,stateToken.nonce,stateToken.exp,now()))
    return response('invalid_or_replayed',409,{},cookie('',0));
   const stripe=stripeFactory(cfg.key);
   const tenant=await stripe.accounts.retrieve(null);
   if(tenant?.id!==platform||(tenant.livemode!==undefined&&tenant.livemode!==false))
     return response('platform_unverified',503);
   if(returned){
    const connected=await stripe.accounts.retrieve(stateToken.id);
    if(!exactAccount(connected,stateToken.id,cfg.actor))return response('binding_unverified',409,{},cookie('',0));
    if(!ready(connected))return response('requirements_pending',200,{},cookie('',0));
    if(!await ledger.complete(cfg.actor,stateToken.id,stateToken.nonce,now()))
      return response('reconciliation_required',409,{},cookie('',0));
    return response('sandbox_verified',200,{},cookie('',0));
   }
   const at=now();
   const row=await ledger.reserve(cfg.actor,at);
   if(!row||row.actor!==cfg.actor||!uuid.test(row.requestId??'')||
      !Number.isSafeInteger(row.createdAt)||row.createdAt>at||
      (!row.accountId&&row.createdAt<=at-reservationMaxAge))return response('reconciliation_required',409);
   if(row.accountId&&(!accountId.test(row.accountId)||forbiddenAccounts.has(row.accountId)))
     return response('binding_unverified',409);
   const connected=row.accountId?await stripe.accounts.retrieve(row.accountId):await stripe.accounts.create({
    country:'US',controller:{fees:{payer:'account'},losses:{payments:'stripe'},requirement_collection:'stripe',stripe_dashboard:{type:'full'}},
    capabilities:{card_payments:{requested:true},transfers:{requested:true}},
    metadata:{profile_id:cfg.actor,soldkicks_ordinary_scope:ordinarySandboxScope},
   },{idempotencyKey:'sk-ordinary-test-v1-'+row.requestId});
   if(!exactAccount(connected,row.accountId??connected?.id,cfg.actor))return response('binding_unverified',409);
   if(!row.accountId&&!await ledger.bind(cfg.actor,row.requestId,connected.id))return response('reconciliation_required',409);
   const nonce=randomUUID(),expiresAt=at+lifetime;
   if(!await ledger.issue(cfg.actor,connected.id,nonce,expiresAt,at))return response('reconciliation_required',409);
   const link=await stripe.accountLinks.create({account:connected.id,type:'account_onboarding',
     refresh_url:cfg.origin+'/sell/ordinary-sandbox',return_url:cfg.origin+base+'/return'});
   if(!exactLink(link?.url))return response('provider_link_unverified',503);
   return response('continue_on_stripe',200,{url:link.url},cookie(sign(cfg.secret,expiresAt,nonce,cfg.actor,connected.id),lifetime/1000));
  }catch{return response('unconfirmed',503);}
 };
}
