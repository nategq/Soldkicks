import 'server-only';
import {admin,viewer} from '@/lib/server';
import type {SupplierExport} from './supplier-fulfillment-csv';
import type {SupplierFulfillmentScope} from './supplier-fulfillment-token';

type QueueRow=SupplierExport&{title:string;status:string;created_at:string;supplier_order_id:string|null;can_export:boolean};

export function supplierTrackingKey(){
  const explicit=process.env.SUPPLIER_TRACKING_SECRET?.trim();
  const shared=process.env.CRON_SECRET?.trim();
  const selected=explicit||shared;
  return selected&&selected.length>=24?selected:null;
}

export function verifiedAdmin(user:{email?:string;email_confirmed_at?:string}|null){
  const allowed=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  return Boolean(allowed&&user?.email_confirmed_at&&user.email?.toLowerCase()===allowed);
}

export async function supplierFulfillmentActor(scope:SupplierFulfillmentScope){
  const user=await viewer();
  return user?.email_confirmed_at&&(scope==='seller'||verifiedAdmin(user))?user:null;
}

export async function supplierFulfillmentQueue(scope:SupplierFulfillmentScope){
  const user=await supplierFulfillmentActor(scope);
  if(!user)return [];
  const result=await admin().rpc('supplier_hub_orders',{p_actor:user.id,p_official:scope==='official'});
  if(result.error)throw new Error('Supplier fulfillment queue unavailable');
  return (result.data as QueueRow[]).map(row=>({
    id:row.id,title:row.title,status:row.status,createdAt:row.created_at,
    canExport:row.can_export,supplierName:row.supplier_name,supplierSku:row.supplier_sku,supplierOrderId:row.supplier_order_id,
  }));
}

export async function supplierFulfillmentExport(actorId:string,scope:SupplierFulfillmentScope,orderId:string){
  const result=await admin().rpc('supplier_hub_orders',{p_actor:actorId,p_official:scope==='official',p_order:orderId}).maybeSingle();
  if(result.error)throw new Error('Supplier fulfillment export unavailable');
  return result.data as QueueRow|null;
}
