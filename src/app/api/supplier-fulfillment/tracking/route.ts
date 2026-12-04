import {z} from 'zod';
import {revalidatePath} from 'next/cache';
import {admin} from '@/lib/server';
import {notifyOrder} from '@/lib/email';
import {supplierOrderId} from '@/lib/dropship-input';
import {shippingCarriers} from '@/lib/orders';
import {supplierTrackingKey,verifiedAdmin} from '@/lib/supplier-fulfillment-server';
import {verifySupplierTrackingToken} from '@/lib/supplier-fulfillment-token';

export const dynamic='force-dynamic';
const maximumBytes=4096;
const inputSchema=z.object({
  supplierOrderId,
  carrier:z.enum(shippingCarriers),
  trackingNumber:z.string().trim().min(1).max(48).transform(value=>value.replace(/\s/g,'').toUpperCase()),
}).strict();
function reply(error:string,status:number){
  return Response.json(status===200?{received:true}:{error},{status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
}

async function readShipment(req:Request){
  if(!req.headers.get('content-type')?.toLowerCase().startsWith('application/json')||
    (Number(req.headers.get('content-length'))>maximumBytes))return null;
  const reader=req.body?.getReader();
  if(!reader)return null;
  const chunks:Uint8Array[]=[];
  let size=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>maximumBytes){void reader.cancel().catch(()=>{});return null;}
    chunks.push(value);
  }
  return inputSchema.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

export async function POST(request:Request){
  const token=request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
  const key=supplierTrackingKey();
  if(!key||!token)return reply('Unauthorized',401);
  const claim=verifySupplierTrackingToken(key,token,Math.floor(Date.now()/1000));
  if(!claim)return reply('Unauthorized',401);

  let input;
  try{input=await readShipment(request);}catch{return reply('Invalid tracking details',400);}
  if(!input?.success)return reply('Invalid tracking details',400);
  try{
    const client=admin();
    if(claim.scope==='official'){
      const owner=await client.auth.admin.getUserById(claim.actorId);
      if(owner.error||!verifiedAdmin(owner.data.user))return reply('Order unavailable',404);
    }
    const response=await client.rpc('supplier_hub_accept_tracking',{
      p_actor:claim.actorId,p_official:claim.scope==='official',p_order:claim.orderId,
      p_supplier_order:input.data.supplierOrderId,p_carrier:input.data.carrier,p_tracking:input.data.trackingNumber,
    });
    if(response.error?.code==='22023')return reply('Invalid tracking details for this carrier',400);
    if(response.error)return reply('Temporarily unavailable',503);
    if(response.data!==true)return reply('Order unavailable',404);
    await notifyOrder(claim.orderId,'shipping');
    revalidatePath('/orders/'+claim.orderId);
    revalidatePath('/profile');
    revalidatePath('/sell');
    revalidatePath('/admin/official-drops');
    return reply('',200);
  }catch{return reply('Temporarily unavailable',503);}
}
