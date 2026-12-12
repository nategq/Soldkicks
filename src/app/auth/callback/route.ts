import {db} from '@/lib/server';
import {authRedirect,finishEmailLink,linkHeaders} from '@/lib/auth-link-response';

import {ordinarySandboxAuthOrigin} from '@/lib/ordinary-sandbox-auth-origin.mjs';

export async function GET(request:Request) {
  const redirectOrigin=ordinarySandboxAuthOrigin(request);
  if(redirectOrigin===null)return new Response('Sandbox authentication unavailable',{status:404,headers:linkHeaders});
  const code=new URL(request.url).searchParams.get('code');
  if(!code) return authRedirect('/login?error=callback',redirectOrigin);
  const auth=(await db()).auth;
  const {data,error}=await auth.exchangeCodeForSession(code);
  if(error||!data.session) return authRedirect('/login?error=callback',redirectOrigin);
  // Retain legacy same-browser PKCE links that were already sent.
  return finishEmailLink(auth,data.session,data.user,'redirectType' in data&&data.redirectType==='recovery',redirectOrigin);
}
