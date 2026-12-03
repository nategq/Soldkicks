import {cookies} from 'next/headers';
import {db,origin} from '@/lib/server';
import {makeRecoveryToken,recoveryCookie,recoveryLifetime,recoveryPath} from '@/lib/recovery-token';

function redirect(path:string) {
  return new Response(null,{status:303,headers:{
    Location:origin()+path,
    'Cache-Control':'no-store',
    'Referrer-Policy':'no-referrer',
    'X-Robots-Tag':'noindex, nofollow',
  }});
}

export async function GET(request:Request) {
  const code=new URL(request.url).searchParams.get('code');
  if (!code) return redirect('/login?error=callback');
  const auth=(await db()).auth;
  const {data,error}=await auth.exchangeCodeForSession(code);
  if(error||!data.session) return redirect('/login?error=callback');
  // The PKCE verifier created by Supabase's recovery call supplies the flow type.
  if(!('redirectType' in data)||data.redirectType!=='recovery') return redirect('/profile');
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  const {data:verified}=await auth.getClaims(data.session.access_token);
  const {sub,session_id:sessionId}=verified?.claims??{};
  if(!key||typeof sub!=='string'||typeof sessionId!=='string'||!data.user?.email_confirmed_at){
    await auth.signOut({scope:'local'});
    return redirect('/login?forgot=1&error=recovery');
  }
  (await cookies()).set(recoveryCookie,makeRecoveryToken(key,sub,sessionId,Math.floor(Date.now()/1000)),{
    path:recoveryPath,httpOnly:true,sameSite:'lax',secure:origin().startsWith('https://'),maxAge:recoveryLifetime,
  });
  return redirect(recoveryPath);
}
