import {hasSoldKicksAdminAccess} from './lib/soldkicks-admin-access.mjs';
import {createServerClient} from '@supabase/ssr';
import {NextRequest,NextResponse} from 'next/server';
import {captureListingIntent,listingIntentCookie,listingIntentPath,listingIntentTtlSeconds} from './lib/dropwatch-listing-intent';
import {liveAuctionVerificationRoomId} from './lib/soldkicks-live-auction-browser-verification.mjs';
import {auctionSellerIntentCookie,auctionSellerSetupPath,studioLandingPath} from './lib/studio-signin';

export async function proxy(request: NextRequest) {
  let response=NextResponse.next({request});
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const pathname=request.nextUrl.pathname;
  const matches=(prefix:string)=>pathname===prefix || pathname.startsWith(prefix+'/');
  const privateRoute=['/admin','/profile','/sell','/orders','/refund-review','/account','/checkout','/releases/alerts','/scan/photo','/community'].some(matches);
  const qaRoute=matches('/official-grouped-sandbox')||pathname.toLowerCase()==='/live/'+liveAuctionVerificationRoomId;
  const noindex=qaRoute || privateRoute || matches('/login') || matches('/auth');
  const finish=(result:NextResponse)=>{
    if(noindex) result.headers.set('X-Robots-Tag','noindex, nofollow');
    if(privateRoute||qaRoute) result.headers.set('Cache-Control','private, no-store');
    return result;
  };
  const deny=()=>{
    const redirect=NextResponse.redirect(new URL('/login',request.url));
    response.cookies.getAll().forEach(cookie=>redirect.cookies.set(cookie));
    const release=captureListingIntent(pathname,request.nextUrl.searchParams,request.headers,request.method);
    if(release)redirect.cookies.set(listingIntentCookie,release,{
      path:listingIntentPath,httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production'||request.nextUrl.protocol==='https:',
      maxAge:listingIntentTtlSeconds,
    });
    const sellerIntent=pathname===auctionSellerSetupPath?'1':pathname==='/profile'&&request.nextUrl.searchParams.get('view')==='seller'?'profile':null;
    if(process.env.VERCEL_ENV==='production'&&sellerIntent&&request.method==='GET'&&
       request.headers.get('sec-fetch-mode')==='navigate'){
      redirect.cookies.set(auctionSellerIntentCookie,sellerIntent,{path:studioLandingPath,httpOnly:true,sameSite:'lax',secure:true,maxAge:1800});
    }
    return finish(redirect);
  };
  if (!url || !key) return privateRoute?deny():finish(response);
  const client=createServerClient(url,key,{cookies:{
    getAll:()=>request.cookies.getAll(),
    setAll(values){
      values.forEach(({name,value})=>request.cookies.set(name,value));
      response=NextResponse.next({request});
      values.forEach(({name,value,options})=>response.cookies.set(name,value,options));
    },
  }});
  const {data:{user},error}=await client.auth.getUser();
  if(privateRoute && pathname!=='/admin' && (error || !user)) return deny();
  if(matches('/admin') && pathname!=='/admin'){
    if(error||!hasSoldKicksAdminAccess(user)){
      const forbidden=new NextResponse('Forbidden',{status:403});
      response.cookies.getAll().forEach(cookie=>forbidden.cookies.set(cookie));
      return finish(forbidden);
    }
  }
  return finish(response);
}

// These auth endpoints replace a session and set their own private headers.
// Do not refresh a preexisting session in middleware on the same response.
export const config={matcher:['/((?!api/|_next/|auth/callback|auth/email|.*\\..*).*)']};
