type AuthenticatedIdentity={
  email?:string|null;
  email_confirmed_at?:string|null;
};

export type SignedInAccount={email:string;verified:boolean};

export function accountIdentity(actor:AuthenticatedIdentity|null|undefined):SignedInAccount|null{
  if(!actor?.email)return null;
  return {email:actor.email,verified:Boolean(actor.email_confirmed_at)};
}

// This endpoint identifies the current cookie holder only; it takes no profile ID
// and must not inherit any cache policy from the public shell.
export async function privateAccountResponse(request:Request, readActor:()=>Promise<AuthenticatedIdentity|null>){
  const headers={'Cache-Control':'private, no-store, max-age=0','Vary':'Cookie, Origin, Sec-Fetch-Site','X-Robots-Tag':'noindex, nofollow'};
  const site=request.headers.get('sec-fetch-site');
  const origin=request.headers.get('origin');
  if((site&&site!=='same-origin')||(origin&&origin!==new URL(request.url).origin))
    return Response.json({account:null},{status:403,headers});
  try{
    const actor=await readActor();
    return Response.json({account:accountIdentity(actor)},{status:actor?200:401,headers});
  }catch{
    return Response.json({account:null},{status:503,headers});
  }
}
