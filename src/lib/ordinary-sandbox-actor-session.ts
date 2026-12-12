import 'server-only';
import {db} from '@/lib/server';

/** Use only this request's real cookie session; never accept actor access tokens from input. */
export function ordinarySandboxRequestActorSession(){
 let cached:ReturnType<typeof readActorSession>|undefined;
 return ()=>cached??=(readActorSession());
}

async function readActorSession(){
 const auth=(await db()).auth;
 const {data:sessionData,error:sessionError}=await auth.getSession();
 const session=sessionData?.session;
 if(sessionError||!session?.access_token||!session.user?.id)return null;
 const token=session.access_token;
 const [userResult,claimsResult]=await Promise.all([auth.getUser(token),auth.getClaims(token)]);
 const user=userResult.data?.user,claims=claimsResult.data?.claims;
 if(userResult.error||claimsResult.error||!user||!claims||
    user.id!==session.user.id||claims.sub!==user.id||!user.email_confirmed_at||user.is_anonymous!==false||
    claims.is_anonymous!==false)return null;
 return {actor:user.id,emailVerified:true,anonymous:false,token,claims};
}
