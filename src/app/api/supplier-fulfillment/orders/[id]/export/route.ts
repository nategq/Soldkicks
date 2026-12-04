import {z} from 'zod';
import {origin} from '@/lib/server';
import {supplierOrderCsv} from '@/lib/supplier-fulfillment-csv';
import {supplierFulfillmentActor,supplierFulfillmentExport,supplierTrackingKey} from '@/lib/supplier-fulfillment-server';
import {makeSupplierTrackingToken} from '@/lib/supplier-fulfillment-token';

export const dynamic='force-dynamic';
const privateHeaders={
  'Cache-Control':'private, no-store, max-age=0',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'X-Robots-Tag':'noindex, nofollow','Cross-Origin-Resource-Policy':'same-origin',
};
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const scope=new URL(request.url).searchParams.get('scope');
  const site=request.headers.get('sec-fetch-site');
  if((site&&site!=='same-origin'&&site!=='none')||!z.uuid().safeParse(id).success||(scope!=='official'&&scope!=='seller')){
    return new Response(null,{status:404,headers:privateHeaders});
  }
  try{
    const user=await supplierFulfillmentActor(scope);
    if(!user)return new Response(null,{status:404,headers:privateHeaders});
    const order=await supplierFulfillmentExport(user.id,scope,id);
    if(!order)return new Response(null,{status:404,headers:privateHeaders});
    const key=supplierTrackingKey();
    const callback=key?{url:origin()+'/api/supplier-fulfillment/tracking',
      token:makeSupplierTrackingToken(key,{orderId:id,actorId:user.id,scope},Math.floor(Date.now()/1000))}:undefined;
    return new Response(supplierOrderCsv(order,callback),{headers:{
      ...privateHeaders,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="soldkicks-order-'+id+'.csv"',
    }});
  }catch{
    return new Response(null,{status:503,headers:privateHeaders});
  }
}
