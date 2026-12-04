import {z} from 'zod';
import {admin,endpoint,RequestError} from '@/lib/server';
import {supplierScopes} from '@/lib/supplier-catalog';
import {readSupplierBody,supplierHubViewer} from '@/lib/supplier-catalog-server';

export const POST=endpoint(async request=>{
  const {scope,itemId,priceCents,stock}=z.object({
    scope:supplierScopes,itemId:z.uuid(),priceCents:z.number().int().min(500).max(1000000),
    stock:z.number().int().min(1).max(10000),photoRights:z.literal(true),
  }).strict().parse(await readSupplierBody(request,5000));
  const user=await supplierHubViewer(scope);
  const {data,error}=await admin().rpc('soldkicks_import_supplier_item',{p_user:user.id,p_scope:scope,p_item:itemId,p_price:priceCents,p_stock:stock});
  if(error?.code==='P0001')throw new RequestError(error.message,409);
  if(error)throw error;
  return {listingId:data};
});
