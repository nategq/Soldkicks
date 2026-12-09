// Dormant transport. Payment collection remains closed independently.
const origin='https://soldkicks.com';
const database='https://aloahvgxogdhyflipppr.supabase.co';
const safeId=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow',Vary:'Cookie, Origin, Sec-Fetch-Site'};
const response=(body,status)=>Response.json(body,{status,headers});
const notFound=()=>response({state:'unavailable'},404);

export function readMultiSellerOrderEvidenceKey(env=process.env){
 const key=env.SOLDKICKS_MULTI_SELLER_ORDER_EVIDENCE_READ_KEY;
 if(env.VERCEL_ENV!=='production'||env.NEXT_PUBLIC_APP_URL!==origin||env.NEXT_PUBLIC_SUPABASE_URL!==database||
  env.SOLDKICKS_MULTI_SELLER_ORDER_EVIDENCE_MODE!=='read-only'||!/^rk_live_[A-Za-z0-9]{16,}$/.test(key??'')||
  [env.STRIPE_SECRET_KEY,env.STRIPE_LIVE_SECRET_KEY,env.SOLDKICKS_DIRECT_AUCTION_WORKER_STRIPE_KEY,
   env.SOLDKICKS_DIRECT_AUCTION_RECONCILE_KEY,env.SOLDKICKS_DIRECT_AUCTION_OPERATOR_STRIPE_READ_KEY,
   env.SOLDKICKS_MULTI_SELLER_AUCTION_STRIPE_KEY,env.SOLDKICKS_MULTI_SELLER_AUCTION_WORKER_KEY,
   env.SOLDKICKS_MULTI_SELLER_AUCTION_RECONCILE_KEY,env.SOLDKICKS_MULTI_SELLER_AUCTION_BUYER_KEY,
   env.SOLDKICKS_MULTI_SELLER_AUCTION_WINNER_AUTH_KEY,env.SOLDKICKS_OPEN_SELLER_LIVE_KEY].includes(key))return null;
 return key;
}

/** @param {Request} request @param {string} id
 * @param {{env:Record<string,string|undefined>,
 * viewer:()=>Promise<{id:string,emailVerified:boolean,isAnonymous:boolean}|null>,
 * observe:(args:{key:string,orderId:string,viewer:{id:string,emailVerified:boolean,isAnonymous:boolean}})=>Promise<unknown>}} ports */
export async function getMultiSellerOrderEvidence(request,id,{env,viewer,observe}){
 const key=readMultiSellerOrderEvidenceKey(env);
 if(!key||request.method!=='GET'||!safeId(id))return notFound();
 const url=new URL(request.url);
 const requestOrigin=request.headers.get('origin');
 const site=request.headers.get('sec-fetch-site');
 if(url.origin!==origin||url.pathname!=='/api/orders/'+id+'/auction-evidence'||url.search||
   (requestOrigin!==null&&requestOrigin!==origin)||(site!==null&&!['none','same-origin'].includes(site)))return notFound();
 try{
  const actor=await viewer();
  if(!safeId(actor?.id)||actor.emailVerified!==true||actor.isAnonymous!==false)return notFound();
  const result=await observe({key,orderId:id,viewer:actor});
  if(result?.state==='manual_review')return response({state:'manual_review'},409);
  if(!['captured','refunded'].includes(result?.state)||result.orderId!==id||
   !['buyer','seller'].includes(result.role)||result.currency!=='usd'||
   !Number.isSafeInteger(result.amountCents)||result.amountCents<500||result.amountCents>1_000_000)return notFound();
  return response({state:result.state,orderId:id,role:result.role,amountCents:result.amountCents,currency:'usd'},200);
 }catch{return notFound();}
}
