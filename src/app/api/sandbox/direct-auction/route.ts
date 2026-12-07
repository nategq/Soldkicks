import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {handleDirectSandboxAuction} from '@/lib/seller-direct-auction-routes.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request) {
  return handleDirectSandboxAuction(request,{env:process.env,Stripe,client:admin,loadViewer:viewer});
}
