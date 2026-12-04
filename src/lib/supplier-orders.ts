import 'server-only';
import {admin} from '@/lib/server';

export type SupplierOrder={order_id:string;supplier_name:string;supplier_url:string|null;supplier_sku:string;supplier_order_id:string|null};

export async function loadSupplierOrders(actor:string,isAdmin:boolean,orderIds:string[]){
  const rows=new Map<string,SupplierOrder>();
  if(!orderIds.length)return rows;
  const client=admin();
  for(let i=0;i<orderIds.length;i+=100){
    const {data,error}=await client.rpc('soldkicks_supplier_orders',{p_actor:actor,p_admin:isAdmin,p_orders:orderIds.slice(i,i+100)});
    if(error){console.warn('Supplier order details unavailable',error.code);continue;}
    for(const row of (data??[]) as SupplierOrder[])rows.set(row.order_id,row);
  }
  return rows;
}
