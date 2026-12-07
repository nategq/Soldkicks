import {NextResponse} from 'next/server';
import {db,viewer} from '@/lib/server';
import {sellerEntry} from '@/lib/seller-entry.mjs';
import {sellerDashboardAccess} from '@/lib/seller-dashboard-access';

export const dynamic='force-dynamic';

export async function GET(){
  const user=await viewer();
  const role=user?await sellerDashboardAccess(await db(),user.id,false).catch(()=> 'buyer'):null;
  return new NextResponse(null,{status:303,headers:{
    Location:sellerEntry(Boolean(user),role==='verified').href,
    'Cache-Control':'private, no-store',
  }});
}
