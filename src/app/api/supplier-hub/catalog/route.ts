import {randomBytes} from 'node:crypto';
import {z} from 'zod';
import {admin,endpoint,RequestError} from '@/lib/server';
import {parseSupplierCSV,supplierName,supplierProviders,supplierScopes,supplierVariants} from '@/lib/supplier-catalog';
import {fetchSupplierVariants} from '@/lib/supplier-catalog-providers';
import {hashSupplierFeedToken,readSupplierBody,saveSupplierCatalog,supplierHubViewer} from '@/lib/supplier-catalog-server';

const connect=z.object({
  action:z.literal('connect').optional(),scope:supplierScopes,provider:supplierProviders,name:supplierName,
  officialSupplierId:z.uuid().optional(),
  csv:z.string().max(175000).optional(),token:z.string().trim().min(8).max(512).regex(/^[A-Za-z0-9._~+/=-]+$/).optional(),
  sourceId:z.string().trim().regex(/^[A-Za-z0-9_-]{1,60}$/).optional(),storeId:z.string().trim().regex(/^\d{1,20}$/).optional(),
  category:z.enum(['sneakers','streetwear']).optional(),sizeSystem:z.enum(['US','EU']).optional(),
  shippingCents:z.number().int().min(0).max(1000000).optional(),shipMin:z.number().int().min(1).max(30).optional(),
  shipMax:z.number().int().min(1).max(30).optional(),
}).strict();
const share=z.object({action:z.literal('share'),scope:z.literal('official'),connectionId:z.uuid(),officialSupplierId:z.uuid().optional(),shared:z.boolean()}).strict();

export const POST=endpoint(async request=>{
  const body=await readSupplierBody(request);
  const input=z.union([connect,share]).parse(body);
  const user=await supplierHubViewer(input.scope);
  const db=admin();
  if(input.action==='share'){
    if(input.shared&&!input.officialSupplierId)throw new RequestError('Select an approved supplier before sharing.',409);
    if(input.shared){
      const {data,error}=await db.rpc('soldkicks_verified_supplier',{p_supplier:input.officialSupplierId!});
      if(error)throw error;
      if(!data)throw new RequestError('That supplier is not approved and active.',409);
    }
    const {data,error}=await db.from('supplier_catalog_connections').update({shared:input.shared,official_supplier_id:input.officialSupplierId??null})
      .eq('id',input.connectionId).eq('owner_id',user.id).eq('scope','official').select('id').maybeSingle();
    if(error)throw error;
    if(!data)throw new RequestError('Supplier catalog not found.',404);
    return {connectionId:data.id,shared:input.shared};
  }
  // A CSV, webhook or vendor API is not itself proof of sourcing rights.
  // Seller accounts can browse and import shared, approved catalogs only.
  if(input.scope!=='official'||!input.officialSupplierId)
    throw new RequestError('Connect a supplier only after SoldKicks has verified its sourcing terms.',409);
  const {data:verified,error:verificationError}=await db.rpc('soldkicks_verified_supplier',{p_supplier:input.officialSupplierId});
  if(verificationError||verified!==true)throw new RequestError('This supplier is not verified for SoldKicks.',409);
  const {data:prior,error:priorError}=await db.from('supplier_catalog_connections').select('id')
    .eq('owner_id',user.id).eq('scope',input.scope).eq('provider',input.provider).eq('name',input.name).maybeSingle();
  if(priorError)throw priorError;
  if(!prior){
    const {count,error}=await db.from('supplier_catalog_connections').select('id',{count:'exact',head:true}).eq('owner_id',user.id).eq('scope',input.scope);
    if(error)throw error;
    if((count??0)>=30)throw new RequestError('Your supplier catalog limit is 30 connections.',409);
  }
  const items=await (async ()=>{
    if(input.provider==='webhook')return [];
    if(input.provider==='csv'){
      if(!input.csv)throw new RequestError('Provide a CSV catalog.',400);
      try{return parseSupplierCSV(input.csv);}
      catch(error){throw new RequestError(error instanceof Error?error.message:'Review the CSV format.',400);}
    }
    if(!input.token||!input.sourceId||!input.category||input.shippingCents===undefined||!input.shipMin||!input.shipMax||input.shipMax<input.shipMin)
      throw new RequestError('Provide a supplier token, product ID, category, US shipping cost and shipping window.',400);
    return supplierVariants.parse(await fetchSupplierVariants({
      provider:input.provider,token:input.token,sourceId:input.sourceId,storeId:input.storeId,category:input.category,
      sizeSystem:input.sizeSystem,shippingCents:input.shippingCents,shipMin:input.shipMin,shipMax:input.shipMax,
    }));
  })();
  const webhookToken=input.provider==='webhook'?randomBytes(32).toString('base64url'):undefined;
  const {data,error}=await db.from('supplier_catalog_connections').upsert({
    owner_id:user.id,scope:input.scope,provider:input.provider,name:input.name,official_supplier_id:input.officialSupplierId,
    ...(webhookToken?{feed_token_hash:hashSupplierFeedToken(webhookToken)}:{}),
  },{onConflict:'owner_id,scope,provider,name'}).select('id').single();
  if(error)throw error;
  return {connectionId:data.id,imported:items.length?await saveSupplierCatalog(data.id,items):0,...(webhookToken?{webhookToken}:{})};
});
