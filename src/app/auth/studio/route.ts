import {type NextRequest,NextResponse} from 'next/server';
import {configured,db} from '@/lib/server';
import {linkHeaders} from '@/lib/auth-link-response';
import {findPublicDrop} from '@/lib/dropwatch-public';
import {sellerDashboardAccess} from '@/lib/seller-dashboard-access';
import {auctionSellerIntentCookie,auctionSellerSetupPath,studioDestination,studioLandingPath} from '@/lib/studio-signin';
import {privateSellerSetupDestination} from '@/lib/seller-invite-landing.mjs';
import {listingIntentCookie,listingIntentPath,releaseIntentId,releaseListingResume} from '@/lib/dropwatch-listing-intent';

const redirect=(path:string)=>new NextResponse(null,{status:303,headers:{...linkHeaders,Location:path}});

export async function GET(request:NextRequest) {
  if(!configured())return redirect('/login');
  const client=await db();
  const {data,error}=await client.auth.getUser();
  if(error||!data.user)return redirect('/login');
  // Use the existing authenticated profile RPC; don't look up billing or mutate roles.
  const access=await sellerDashboardAccess(client,data.user.id,false).catch(()=> 'buyer');
  const rawIntent=request.cookies.get(listingIntentCookie)?.value;
  const releaseId=releaseIntentId(rawIntent);
  const drop=releaseId?await findPublicDrop(client,releaseId).catch(()=>null):null;
  const sellerIntent=request.cookies.get(auctionSellerIntentCookie)?.value;
  const sellerSetup=process.env.VERCEL_ENV==='production'
    ?sellerIntent==='1'?auctionSellerSetupPath:sellerIntent==='profile'?'/profile?view=seller':null
    :null;
  const response=redirect(sellerSetup??releaseListingResume(access,drop?.id)??privateSellerSetupDestination(process.env,data.user)??studioDestination(access));
  if(sellerIntent!==undefined)response.cookies.set(auctionSellerIntentCookie,'',{
    path:studioLandingPath,httpOnly:true,sameSite:'lax',secure:true,maxAge:0,
  });
  if(rawIntent!==undefined)response.cookies.set(listingIntentCookie,'',{
    path:listingIntentPath,httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production'||request.nextUrl.protocol==='https:',
    maxAge:0,
  });
  return response;
}
