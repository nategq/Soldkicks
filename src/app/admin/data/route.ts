import {hasSoldKicksAdminAccess} from '../../../lib/soldkicks-admin-access.mjs';
import {admin,viewer} from '@/lib/server';
export const dynamic='force-dynamic';
export async function GET(request:Request){const user=await viewer();if(!hasSoldKicksAdminAccess(user))return new Response(null,{status:403});const range=new URL(request.url).searchParams.get('range')||'24H';if(!['1H','24H','7D','30D','ALL'].includes(range))return new Response(null,{status:400});const {data,error}=await admin().rpc('admin_terminal',{p_range:range});return Response.json(error?{error:'Analytics unavailable'}:data,{status:error?503:200,headers:{'Cache-Control':'private, no-store'}});}
