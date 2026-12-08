import {db} from '@/lib/server';
import {authRedirect,finishEmailLink} from '@/lib/auth-link-response';
import {claimSignupDisplayName} from '@/lib/signup-display-name';

export async function GET(request:Request) {
  const code=new URL(request.url).searchParams.get('code');
  if(!code) return authRedirect('/login?error=callback');
  const client=await db();
  const auth=client.auth;
  const {data,error}=await auth.exchangeCodeForSession(code);
  if(error||!data.session) return authRedirect('/login?error=callback');
  // Retain legacy same-browser PKCE links that were already sent.
  const recovery='redirectType' in data&&data.redirectType==='recovery';
  if(!recovery&&await claimSignupDisplayName(client,data.user)==='taken')return authRedirect('/profile?username=taken');
  return finishEmailLink(auth,data.session,data.user,recovery);
}
