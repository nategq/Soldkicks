import {configured,db} from '@/lib/server';
import {linkHeaders} from '@/lib/auth-link-response';
import {sellerDashboardAccess} from '@/lib/seller-dashboard-access';
import {studioDestination} from '@/lib/studio-signin';

const redirect=(path:'/login'|ReturnType<typeof studioDestination>)=>
  new Response(null,{status:303,headers:{...linkHeaders,Location:path}});

export async function GET() {
  if(!configured())return redirect('/login');
  const client=await db();
  const {data,error}=await client.auth.getUser();
  if(error||!data.user)return redirect('/login');
  // Use the existing authenticated profile RPC; don't lookup Stripe or mutate roles.
  // Legacy sellers can still open the existing seller dashboard manually.
  const access=await sellerDashboardAccess(client,data.user.id,false).catch(()=> 'buyer');
  return redirect(studioDestination(access));
}
