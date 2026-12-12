import {db} from '@/lib/server';
import {authRedirect,emailLinkOrigin,finishEmailLink} from '@/lib/auth-link-response';

export async function GET(request:Request) {
  const base=emailLinkOrigin(request);
  const code=new URL(request.url).searchParams.get('code');
  if(!code) return authRedirect('/login?error=callback',base);
  const auth=(await db()).auth;
  const {data,error}=await auth.exchangeCodeForSession(code);
  if(error||!data.session) return authRedirect('/login?error=callback',base);
  // Retain legacy same-browser PKCE links that were already sent.
  return finishEmailLink(auth,data.session,data.user,'redirectType' in data&&data.redirectType==='recovery',base);
}
