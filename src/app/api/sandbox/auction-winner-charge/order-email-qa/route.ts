import {admin} from '@/lib/server';
import {renderMarketplaceNotice} from '@/lib/marketplace-notification-policy';
import {handleSandboxOrderNotice} from '@/lib/soldkicks-auction-order-email-qa.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request){
  async function rpc(op:string,arg:Record<string,unknown>){
    const {data,error}=await admin().rpc('soldkicks_winner_order_email_qa',{op,arg});
    if(error)throw Error('Sandbox order email ledger unavailable');
    return data;
  }
  try{
    return await handleSandboxOrderNotice(request,{
      env:process.env,render:renderMarketplaceNotice,
      lookup:(orderId:string,buyerId:string,sellerId:string)=>rpc('lookup',{orderId,buyerId,sellerId}),
      reserve:(orderId:string,buyerId:string,sellerId:string,kind:string,fingerprint:string)=>
        rpc('reserve',{orderId,buyerId,sellerId,kind,fingerprint}),
      mark:(orderId:string,buyerId:string,sellerId:string,kind:string,lease:string,providerId:string)=>
        rpc('mark',{orderId,buyerId,sellerId,kind,lease,providerId}),
    });
  }catch{
    return Response.json({available:false},{status:503,headers:{'Cache-Control':'private,no-store'}});
  }
}
