import {cookies} from 'next/headers';
import {db,origin} from '@/lib/server';
import {recoveryCookie,recoveryPath,validRecoveryToken} from '@/lib/recovery-token';

export async function verifiedRecovery(){
  const jar=await cookies();
  const marker=jar.get(recoveryCookie)?.value;
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!marker||!key) return null;
  const auth=(await db()).auth;
  const {data}=await auth.getClaims();
  const {sub,session_id:sessionId}=data?.claims??{};
  if(typeof sub!=='string'||typeof sessionId!=='string'||
    !validRecoveryToken(marker,key,sub,sessionId,Math.floor(Date.now()/1000))) return null;
  return auth;
}

export async function clearRecovery(){
  (await cookies()).set(recoveryCookie,'',{
    path:recoveryPath,httpOnly:true,sameSite:'lax',secure:origin().startsWith('https://'),maxAge:0,
  });
}
