import {randomBytes} from 'node:crypto';
import {db,origin,validRequestOrigin} from '@/lib/server';
import {authRedirect,finishEmailLink,linkHeaders} from '@/lib/auth-link-response';
import {inviteSessionMatches,privateSellerSetupDestination} from '@/lib/seller-invite-landing.mjs';
import {studioLandingPath} from '@/lib/studio-signin';
import {sellerSignupDestination} from '@/lib/seller-entry.mjs';
import {ordinarySellerEntry,ordinarySellerVerifiedEmailDestination} from '@/lib/ordinary-seller-signin';
import {ordinarySettings} from '@/lib/ordinary-buy-now-runtime';

function flow(value:unknown) {
  return value==='signup'||value==='magiclink'||value==='recovery'||value==='invite'?value:null;
}
const labels={
  signup:['Verify your SoldKicks account','Verify & open SoldKicks'],
  magiclink:['Sign in to SoldKicks','Sign in & open my dashboard'],
  recovery:['Reset your SoldKicks password','Continue to create a new password'],
  invite:['Accept your SoldKicks invitation','Accept invitation & continue'],
} as const;

export async function GET(request:Request) {
  const type=flow(new URL(request.url).searchParams.get('type'));
  if(!type) return authRedirect('/login?error=callback');
  const [title,button]=labels[type];
  const nonce=randomBytes(18).toString('base64');
  // The one-use credential arrives in the fragment, not HTTP access logs or the referrer.
  // A GET, including a mail scanner following the link, must never redeem it.
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style nonce="${nonce}">body{background:#f4f6fa;color:#142036;font:16px/1.5 system-ui;margin:0;padding:24px}main{box-sizing:border-box;max-width:520px;margin:36px auto;background:white;border-top:6px solid #006bb6;border-radius:12px;padding:24px}img{display:block;width:150px;max-width:100%;height:auto}h1{font-size:1.55rem;line-height:1.2}button{background:#f58426;color:#142036;border:0;border-radius:8px;padding:12px 16px;font:inherit;font-weight:700}button:disabled{display:none}a{color:#005a9c}</style></head><body>
<main><img src="/soldkicks-email-logo.png" width="190" height="96" alt="SoldKicks"><h1>${title}</h1>
<p id="hint">This link is missing its code. Please open the latest email or request a new link.</p>
<noscript>Enable JavaScript to continue safely.</noscript>
<form method="post" action="/auth/email">
<input type="hidden" name="type" value="${type}"><input id="token" type="hidden" name="token_hash">
<button id="continue" type="submit" disabled>${button}</button>
</form><p><a href="${type==='recovery'?'/login?forgot=1':'/login'}">Back to SoldKicks sign-in</a></p></main>
<script nonce="${nonce}">function readLink(){const hash=new URLSearchParams(location.hash.slice(1)).get('token_hash');if(location.hash)history.replaceState(null,'',location.pathname+location.search);if(hash&&/^(?:pkce_)?[a-fA-F0-9]{56}$/.test(hash)){document.getElementById('token').value=hash;document.getElementById('hint').textContent='Tap below to use the secure link you requested.';document.getElementById('continue').disabled=false;}}readLink();addEventListener('hashchange',readLink);</script>
</body></html>`,{headers:{...linkHeaders,'Referrer-Policy':'same-origin','Content-Type':'text/html; charset=utf-8','Content-Security-Policy':`default-src 'none'; img-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,'X-Content-Type-Options':'nosniff'}});
}

export async function POST(request:Request) {
  if(!validRequestOrigin(request)||request.headers.get('origin')!==origin()) {
    return new Response('Invalid request origin',{status:403,headers:linkHeaders});
  }
  if(!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')||Number(request.headers.get('content-length'))>1024){
    return authRedirect('/login?error=callback');
  }
  let params:URLSearchParams;
  try{
    const body=await request.text();
    if(body.length>1024) return authRedirect('/login?error=callback');
    params=new URLSearchParams(body);
  }catch{
    return authRedirect('/login?error=callback');
  }
  const type=flow(params.get('type'));
  const tokenHash=params.get('token_hash');
  const failure=type==='recovery'?'/login?forgot=1&error=recovery':'/login?error=callback';
  if(!type||!tokenHash||!/^(?:pkce_)?[a-fA-F0-9]{56}$/.test(tokenHash)) return authRedirect(failure);
  const auth=(await db()).auth;
  const {data,error}=await auth.verifyOtp({type,token_hash:tokenHash});
  if(error||!data.session) return authRedirect(failure);
  if(type==='invite'){
    // Check the identity now being sent in the browser's auth cookie, not the
    // identity attached to the incoming request before the OTP was redeemed.
    const {data:current,error:currentError}=await auth.getUser();
    if(currentError||!inviteSessionMatches(data.session,data.user,current.user))return authRedirect(failure);
    return authRedirect(privateSellerSetupDestination(process.env,current.user)??studioLandingPath);
  }
  if(type==='signup'&&data.user?.id===data.session.user.id&&data.user.user_metadata?.seller_entry===ordinarySellerEntry){
    const destination=ordinarySellerVerifiedEmailDestination(type,data.user.user_metadata.seller_entry,
      data.user.email_confirmed_at,Boolean(ordinarySettings()));
    if(destination)return authRedirect(destination);
  }
  const sellerDestination=sellerSignupDestination(type,data.user,data.session.user);
  if(sellerDestination)return authRedirect(sellerDestination);
  return finishEmailLink(auth,data.session,data.user,type==='recovery');
}
