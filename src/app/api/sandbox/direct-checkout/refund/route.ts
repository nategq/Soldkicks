import Stripe from 'stripe';
import {admin,viewer} from '@/lib/server';
import {handleDirectSandboxRefund} from '@/lib/seller-direct-sandbox-routes.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request){
  return handleDirectSandboxRefund(request,{env:process.env,Stripe,client:admin,loadBuyer:viewer});
}
