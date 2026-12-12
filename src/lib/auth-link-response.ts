import type {SupabaseClient,Session,User} from '@supabase/supabase-js';
import {cookies} from 'next/headers';
import {studioLandingPath} from '@/lib/studio-signin';
import {origin} from '@/lib/server';
import {authLinkOrigin} from '@/lib/auth-link-origin';
import {makeRecoveryToken,recoveryCookie,recoveryLifetime,recoveryPath} from '@/lib/recovery-token';

export const linkHeaders={
  'Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer',
  'X-Robots-Tag':'noindex, nofollow',
};

export function emailLinkOrigin(request:Request) {
  return authLinkOrigin(request.url,origin());
}

export function authRedirect(path:string,base:string) {
  return new Response(null,{status:303,headers:{...linkHeaders,Location:base+path}});
}

export async function finishEmailLink(auth:SupabaseClient['auth'],session:Session,user:User|null,recovery:boolean,base:string) {
  if(!recovery) return authRedirect(studioLandingPath,base);
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  const {data:verified}=await auth.getClaims(session.access_token);
  const {sub,session_id:sessionId}=verified?.claims??{};
  if(!key||typeof sub!=='string'||typeof sessionId!=='string'||!user?.email_confirmed_at){
    await auth.signOut({scope:'local'});
    return authRedirect('/login?forgot=1&error=recovery',base);
  }
  (await cookies()).set(recoveryCookie,makeRecoveryToken(key,sub,sessionId,Math.floor(Date.now()/1000)),{
    path:recoveryPath,httpOnly:true,sameSite:'lax',secure:base.startsWith('https://'),maxAge:recoveryLifetime,
  });
  return authRedirect(recoveryPath,base);
}
