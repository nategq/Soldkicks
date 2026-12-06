import Stripe from 'stripe';
import {admin} from '@/lib/server';
import {handleDirectSandboxWebhook} from '@/lib/seller-direct-sandbox-routes.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request){
  return handleDirectSandboxWebhook(request,{env:process.env,Stripe,client:admin});
}
